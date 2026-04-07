/**
 * office-crypto.ts — Decrypt password-protected Office files (PPTX, DOCX, XLSX).
 *
 * Implements ECMA-376 Standard & Agile Encryption decryption using Web Crypto API.
 * Parses OLE2/CFB container → reads EncryptionInfo → decrypts EncryptedPackage → returns ZIP buffer.
 */

import * as CFB from "cfb";

// ─── Helpers ──────────────────────────────────────────────

function utf16leEncode(str: string): Uint8Array {
    const buf = new Uint8Array(str.length * 2);
    for (let i = 0; i < str.length; i++) {
        const code = str.charCodeAt(i);
        buf[i * 2] = code & 0xFF;
        buf[i * 2 + 1] = (code >> 8) & 0xFF;
    }
    return buf;
}

function concatBuffers(...buffers: Uint8Array[]): Uint8Array {
    const total = buffers.reduce((s, b) => s + b.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const b of buffers) {
        out.set(b, offset);
        offset += b.length;
    }
    return out;
}

function readUint32LE(buf: Uint8Array, offset: number): number {
    return buf[offset] | (buf[offset + 1] << 8) | (buf[offset + 2] << 16) | (buf[offset + 3] << 24);
}

function uint32LEBytes(val: number): Uint8Array {
    return new Uint8Array([val & 0xFF, (val >> 8) & 0xFF, (val >> 16) & 0xFF, (val >> 24) & 0xFF]);
}

async function sha1(data: Uint8Array): Promise<Uint8Array> {
    const hash = await crypto.subtle.digest("SHA-1", data);
    return new Uint8Array(hash);
}

async function sha256(data: Uint8Array): Promise<Uint8Array> {
    const hash = await crypto.subtle.digest("SHA-256", data);
    return new Uint8Array(hash);
}

async function sha512(data: Uint8Array): Promise<Uint8Array> {
    const hash = await crypto.subtle.digest("SHA-512", data);
    return new Uint8Array(hash);
}

type HashFn = (data: Uint8Array) => Promise<Uint8Array>;

function getHashFn(name: string): HashFn {
    const n = name.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (n === "sha512") return sha512;
    if (n === "sha256") return sha256;
    return sha1; // default for Standard Encryption
}

function getHashSize(name: string): number {
    const n = name.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (n === "sha512") return 64;
    if (n === "sha256") return 32;
    return 20; // SHA-1
}

async function aesDecryptCBC(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
    const cryptoKey = await crypto.subtle.importKey(
        "raw", key, { name: "AES-CBC" }, false, ["decrypt"],
    );
    try {
        const decrypted = await crypto.subtle.decrypt(
            { name: "AES-CBC", iv }, cryptoKey, data,
        );
        return new Uint8Array(decrypted);
    } catch {
        // If PKCS#7 padding fails, try with zero-padded
        // WebCrypto enforces PKCS#7, but Office uses zero-padding in some cases
        // Workaround: decrypt block by block manually via encrypt
        return aesDecryptCBCNoPad(key, iv, data);
    }
}

async function aesDecryptCBCNoPad(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
    // Manual CBC decryption without padding validation
    const cryptoKey = await crypto.subtle.importKey(
        "raw", key, { name: "AES-CBC" }, false, ["decrypt"],
    );
    // Add PKCS#7 padding to the end to satisfy WebCrypto
    const blockSize = 16;
    const padded = new Uint8Array(data.length + blockSize);
    padded.set(data);
    // Fill last block with valid PKCS#7 padding
    for (let i = data.length; i < padded.length; i++) {
        padded[i] = blockSize;
    }
    try {
        const decrypted = await crypto.subtle.decrypt(
            { name: "AES-CBC", iv }, cryptoKey, padded,
        );
        return new Uint8Array(decrypted).slice(0, data.length);
    } catch {
        throw new Error("AES decryption failed — wrong password?");
    }
}

// ─── Standard Encryption (ECMA-376) ──────────────────────

interface StandardEncInfo {
    type: "standard";
    keyBits: number;
    hashAlgorithm: string;
    saltValue: Uint8Array;
    encryptedVerifier: Uint8Array;
    encryptedVerifierHash: Uint8Array;
}

function parseStandardEncInfo(data: Uint8Array): StandardEncInfo {
    // Skip vMajor(2) + vMinor(2) + flags(4) = 8 bytes at start
    let offset = 8;
    const headerSize = readUint32LE(data, offset);
    offset += 4;

    // Skip flags(4), sizeExtra(4), algID(4), algIDHash(4)
    offset += 4; // flags
    offset += 4; // sizeExtra
    const algID = readUint32LE(data, offset);
    offset += 4;
    offset += 4; // algIDHash

    const keyBits = readUint32LE(data, offset);
    offset += 4;

    // Jump past header to verifier
    offset = 8 + 4 + headerSize;

    const saltSize = readUint32LE(data, offset);
    offset += 4;

    const saltValue = data.slice(offset, offset + saltSize);
    offset += 16; // salt is always 16

    const encryptedVerifier = data.slice(offset, offset + 16);
    offset += 16;

    const verifierHashSize = readUint32LE(data, offset);
    offset += 4;

    const encryptedVerifierHash = data.slice(offset, offset + 32);

    return {
        type: "standard",
        keyBits: keyBits || 128,
        hashAlgorithm: "SHA1",
        saltValue,
        encryptedVerifier,
        encryptedVerifierHash,
    };
}

async function deriveStandardKey(password: string, info: StandardEncInfo): Promise<Uint8Array> {
    const hashFn = getHashFn(info.hashAlgorithm);
    const passwordBuf = utf16leEncode(password);

    // H0 = SHA-1(salt + password)
    let h = await hashFn(concatBuffers(info.saltValue, passwordBuf));

    // Iterate 50000 times: Hi = SHA-1(i || H(i-1))
    for (let i = 0; i < 50000; i++) {
        h = await hashFn(concatBuffers(uint32LEBytes(i), h));
    }

    // HFinal = SHA-1(Hn || blockKey)
    const blockKey = new Uint8Array([0x14, 0x6E, 0x0B, 0xE7, 0xAB, 0xAC, 0xD0, 0xD6]);
    const hFinal = await hashFn(concatBuffers(h, blockKey));

    // Derive key
    const cbRequiredKeyLength = info.keyBits / 8;
    const cbHash = getHashSize(info.hashAlgorithm);

    const derivedBuf = new Uint8Array(64);
    for (let i = 0; i < derivedBuf.length; i++) {
        derivedBuf[i] = i < cbHash ? (hFinal[i] ^ 0x36) : 0x36;
    }
    const x1 = await hashFn(derivedBuf);

    const derivedBuf2 = new Uint8Array(64);
    for (let i = 0; i < derivedBuf2.length; i++) {
        derivedBuf2[i] = i < cbHash ? (hFinal[i] ^ 0x5C) : 0x5C;
    }
    const x2 = await hashFn(derivedBuf2);

    const x3 = concatBuffers(x1, x2);
    return x3.slice(0, cbRequiredKeyLength);
}

async function decryptStandard(password: string, info: StandardEncInfo, encPackage: Uint8Array): Promise<Uint8Array> {
    const key = await deriveStandardKey(password, info);
    const iv = new Uint8Array(16); // Zero IV for Standard Encryption

    // Verify password
    const verifier = await aesDecryptCBC(key, iv, info.encryptedVerifier);
    const verifierHash = await aesDecryptCBC(key, iv, info.encryptedVerifierHash);
    const testHash = await sha1(verifier);

    if (!testHash.every((b, i) => b === verifierHash[i])) {
        throw new Error("Wrong password");
    }

    // Decrypt the package
    const decrypted = await aesDecryptCBC(key, iv, encPackage);

    // First 8 bytes = original size (LE uint64, we use low 32)
    const origSize = readUint32LE(decrypted, 0);
    return decrypted.slice(8, 8 + origSize);
}

// ─── Agile Encryption (ECMA-376) ─────────────────────────

interface AgileEncInfo {
    type: "agile";
    keyBits: number;
    hashAlgorithm: string;
    saltValue: Uint8Array;
    spinCount: number;
    blockSize: number;
    keyData: {
        saltValue: Uint8Array;
        hashAlgorithm: string;
        keyBits: number;
        blockSize: number;
    };
    encryptedVerifierHashInput: Uint8Array;
    encryptedVerifierHashValue: Uint8Array;
    encryptedKeyValue: Uint8Array;
}

function parseAgileEncInfo(data: Uint8Array): AgileEncInfo {
    // Skip 8-byte header (vMajor + vMinor + flags)
    const xmlStr = new TextDecoder("utf-8").decode(data.slice(8));
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlStr, "application/xml");

    const keyData = doc.querySelector("keyData")!;
    const pwNode = doc.querySelector("passwordKeyEncryptor")
        || doc.querySelector('[uri="http://schemas.microsoft.com/office/2006/keyEncryptor/password"] encryptedKey')
        || doc.querySelector("encryptedKey");

    if (!pwNode) throw new Error("Cannot find password encryptor in Agile EncryptionInfo");

    const b64decode = (s: string | null) => s ? Uint8Array.from(atob(s), c => c.charCodeAt(0)) : new Uint8Array(0);

    return {
        type: "agile",
        keyBits: parseInt(pwNode.getAttribute("keyBits") || "256"),
        hashAlgorithm: pwNode.getAttribute("hashAlgorithm") || "SHA512",
        saltValue: b64decode(pwNode.getAttribute("saltValue")),
        spinCount: parseInt(pwNode.getAttribute("spinCount") || "100000"),
        blockSize: parseInt(pwNode.getAttribute("blockSize") || "16"),
        keyData: {
            saltValue: b64decode(keyData.getAttribute("saltValue")),
            hashAlgorithm: keyData.getAttribute("hashAlgorithm") || "SHA256",
            keyBits: parseInt(keyData.getAttribute("keyBits") || "256"),
            blockSize: parseInt(keyData.getAttribute("blockSize") || "16"),
        },
        encryptedVerifierHashInput: b64decode(pwNode.getAttribute("encryptedVerifierHashInput")),
        encryptedVerifierHashValue: b64decode(pwNode.getAttribute("encryptedVerifierHashValue")),
        encryptedKeyValue: b64decode(pwNode.getAttribute("encryptedKeyValue")),
    };
}

async function agileGenerateKey(
    password: string,
    info: AgileEncInfo,
    blockKeyBytes: Uint8Array,
): Promise<Uint8Array> {
    const hashFn = getHashFn(info.hashAlgorithm);
    const passwordBuf = utf16leEncode(password);

    // H0 = Hash(salt + password)
    let h = await hashFn(concatBuffers(info.saltValue, passwordBuf));

    // Iterate spinCount times: Hi = Hash(i || H(i-1))
    for (let i = 0; i < info.spinCount; i++) {
        h = await hashFn(concatBuffers(uint32LEBytes(i), h));
    }

    // HFinal = Hash(Hn || blockKey)
    const hDerived = await hashFn(concatBuffers(h, blockKeyBytes));

    // cbRequiredKeyLength = keyBits/8, cbHash = hashSize
    const cbRequiredKeyLength = info.keyBits / 8;
    const cbHash = getHashSize(info.hashAlgorithm);

    // If hash output >= required key length, just truncate
    if (cbHash >= cbRequiredKeyLength) {
        return hDerived.slice(0, cbRequiredKeyLength);
    }

    // Otherwise, pad with 0x36 derivation
    const derivedBuf = new Uint8Array(64);
    for (let i = 0; i < derivedBuf.length; i++) {
        derivedBuf[i] = i < cbHash ? (hDerived[i] ^ 0x36) : 0x36;
    }
    const x1 = await hashFn(derivedBuf);
    const derivedBuf2 = new Uint8Array(64);
    for (let i = 0; i < derivedBuf2.length; i++) {
        derivedBuf2[i] = i < cbHash ? (hDerived[i] ^ 0x5C) : 0x5C;
    }
    const x2 = await hashFn(derivedBuf2);
    return concatBuffers(x1, x2).slice(0, cbRequiredKeyLength);
}

async function decryptAgile(password: string, info: AgileEncInfo, encPackage: Uint8Array): Promise<Uint8Array> {
    const hashFn = getHashFn(info.hashAlgorithm);

    // Derive verification keys
    const verifierInputKey = await agileGenerateKey(
        password, info,
        new Uint8Array([0xFE, 0xA7, 0xD2, 0x76, 0x3B, 0x4B, 0x9E, 0x79]),
    );
    const verifierHashKey = await agileGenerateKey(
        password, info,
        new Uint8Array([0xD7, 0xAA, 0x0F, 0x6D, 0x30, 0x61, 0x34, 0x4E]),
    );
    const encKeyKey = await agileGenerateKey(
        password, info,
        new Uint8Array([0x14, 0x6E, 0x0B, 0xE7, 0xAB, 0xAC, 0xD0, 0xD6]),
    );

    // Decrypt verifier
    const iv = info.saltValue.slice(0, info.blockSize);
    const verifierInput = await aesDecryptCBC(verifierInputKey, iv, info.encryptedVerifierHashInput);
    const verifierHash = await aesDecryptCBC(verifierHashKey, iv, info.encryptedVerifierHashValue);

    const computedHash = await hashFn(verifierInput);
    const hashSize = getHashSize(info.hashAlgorithm);

    if (!computedHash.slice(0, hashSize).every((b, i) => b === verifierHash[i])) {
        throw new Error("Wrong password");
    }

    // Decrypt the secret key
    const secretKey = await aesDecryptCBC(encKeyKey, iv, info.encryptedKeyValue);
    const decKey = secretKey.slice(0, info.keyData.keyBits / 8);

    // Decrypt EncryptedPackage in segments of 4096 bytes
    const segmentSize = 4096;
    const dataHashFn = getHashFn(info.keyData.hashAlgorithm);
    const totalSize = readUint32LE(encPackage, 0);
    const encData = encPackage.slice(8);

    const segments: Uint8Array[] = [];
    for (let segIdx = 0; segIdx * segmentSize < encData.length; segIdx++) {
        const start = segIdx * segmentSize;
        const end = Math.min(start + segmentSize, encData.length);
        const segment = encData.slice(start, end);

        // Derive segment IV
        const segIvBuf = concatBuffers(info.keyData.saltValue, uint32LEBytes(segIdx));
        const segIvHash = await dataHashFn(segIvBuf);
        const segIv = segIvHash.slice(0, info.keyData.blockSize);

        const decSegment = await aesDecryptCBC(decKey, segIv, segment);
        segments.push(decSegment);
    }

    const decrypted = concatBuffers(...segments);
    return decrypted.slice(0, totalSize);
}

// ─── Public API ──────────────────────────────────────────

/** Check if buffer is an OLE2 (encrypted Office) file */
export function isOLE2(header: Uint8Array): boolean {
    return header.length >= 4
        && header[0] === 0xD0
        && header[1] === 0xCF
        && header[2] === 0x11
        && header[3] === 0xE0;
}

/** Decrypt a password-protected Office file → returns the decrypted ZIP buffer */
export async function decryptOffice(buffer: ArrayBuffer, password: string): Promise<Uint8Array> {
    const cfb = CFB.read(new Uint8Array(buffer), { type: "array" });

    // Find EncryptionInfo and EncryptedPackage streams
    const encInfoEntry = CFB.find(cfb, "/EncryptionInfo") || CFB.find(cfb, "EncryptionInfo");
    const encPkgEntry = CFB.find(cfb, "/EncryptedPackage") || CFB.find(cfb, "EncryptedPackage");

    if (!encInfoEntry || !encPkgEntry) {
        throw new Error("Not a valid encrypted Office file");
    }

    const encInfoData = new Uint8Array(encInfoEntry.content as ArrayBuffer);
    const encPkgData = new Uint8Array(encPkgEntry.content as ArrayBuffer);

    // Determine encryption type from version
    const vMajor = encInfoData[0] | (encInfoData[1] << 8);
    const vMinor = encInfoData[2] | (encInfoData[3] << 8);

    if (vMajor === 4 && vMinor === 4) {
        // Agile Encryption
        const info = parseAgileEncInfo(encInfoData);
        return decryptAgile(password, info, encPkgData);
    } else if (vMajor === 4 && vMinor === 3) {
        // Extensible — treat as Agile
        const info = parseAgileEncInfo(encInfoData);
        return decryptAgile(password, info, encPkgData);
    } else {
        // Standard Encryption (vMajor 2, 3, 4 with vMinor 2)
        const info = parseStandardEncInfo(encInfoData);
        return decryptStandard(password, info, encPkgData);
    }
}
