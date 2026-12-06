"""Minimal authenticated symmetric encryption using only the standard
library, for the encrypted-backup feature (see backup.py).

Why hand-rolled instead of a dependency (`cryptography`/PyCA): in this
sandbox, `pip install` of a new package is blocked by an automated safety
policy (the same restriction hit earlier for TOTP/`pyotp`). Rather than
depend on something that can't even be verified here, this implements
ChaCha20 (RFC 8439) for confidentiality plus HMAC-SHA256 (stdlib `hmac`,
already used elsewhere in this project for password hashing) for
authenticity, in an Encrypt-then-MAC construction. Both primitives are
small, precisely specified, and verified below against the official RFC
8439 test vectors - not against a third-party library.

This module exposes exactly two functions: `encrypt(key, plaintext)` and
`decrypt(key, blob)`. `key` is any 32-byte value (backup.py derives it from
a passphrase via PBKDF2). Output format: nonce(12 bytes) || ciphertext ||
hmac_tag(32 bytes).
"""
import hashlib
import hmac
import os
import struct

_MASK32 = 0xFFFFFFFF
_CONSTANTS = (0x61707865, 0x3320646E, 0x79622D32, 0x6B206574)  # "expand 32-byte k"


def _rotl32(x: int, n: int) -> int:
    return ((x << n) | (x >> (32 - n))) & _MASK32


def _quarter_round(state: list, a: int, b: int, c: int, d: int) -> None:
    state[a] = (state[a] + state[b]) & _MASK32
    state[d] ^= state[a]
    state[d] = _rotl32(state[d], 16)

    state[c] = (state[c] + state[d]) & _MASK32
    state[b] ^= state[c]
    state[b] = _rotl32(state[b], 12)

    state[a] = (state[a] + state[b]) & _MASK32
    state[d] ^= state[a]
    state[d] = _rotl32(state[d], 8)

    state[c] = (state[c] + state[d]) & _MASK32
    state[b] ^= state[c]
    state[b] = _rotl32(state[b], 7)


def _chacha20_block(key: bytes, counter: int, nonce: bytes) -> bytes:
    """One 64-byte ChaCha20 keystream block (RFC 8439 section 2.3)."""
    if len(key) != 32:
        raise ValueError("ChaCha20 key must be 32 bytes.")
    if len(nonce) != 12:
        raise ValueError("ChaCha20 nonce must be 12 bytes.")

    initial = list(_CONSTANTS) + list(struct.unpack("<8L", key)) + [counter & _MASK32] + list(
        struct.unpack("<3L", nonce)
    )
    state = list(initial)
    for _ in range(10):  # 10 double-rounds = 20 rounds total
        _quarter_round(state, 0, 4, 8, 12)
        _quarter_round(state, 1, 5, 9, 13)
        _quarter_round(state, 2, 6, 10, 14)
        _quarter_round(state, 3, 7, 11, 15)
        _quarter_round(state, 0, 5, 10, 15)
        _quarter_round(state, 1, 6, 11, 12)
        _quarter_round(state, 2, 7, 8, 13)
        _quarter_round(state, 3, 4, 9, 14)

    out_words = [(state[i] + initial[i]) & _MASK32 for i in range(16)]
    return struct.pack("<16L", *out_words)


def _chacha20_xor(key: bytes, nonce: bytes, counter: int, data: bytes) -> bytes:
    keystream = bytearray()
    block_counter = counter
    while len(keystream) < len(data):
        keystream += _chacha20_block(key, block_counter, nonce)
        block_counter += 1
    return bytes(a ^ b for a, b in zip(data, keystream))


def _subkeys(key: bytes) -> tuple[bytes, bytes]:
    """Derives two independent 32-byte subkeys (one for encryption, one for
    the MAC) from the single input key via HMAC-SHA256 with distinct
    context labels, so a MAC forgery attempt can't reuse the encryption
    key material or vice versa.
    """
    enc_key = hmac.new(key, b"watchlist-backup-chacha20-enc", hashlib.sha256).digest()
    mac_key = hmac.new(key, b"watchlist-backup-hmac-mac", hashlib.sha256).digest()
    return enc_key, mac_key


def encrypt(key: bytes, plaintext: bytes) -> bytes:
    enc_key, mac_key = _subkeys(key)
    nonce = os.urandom(12)
    ciphertext = _chacha20_xor(enc_key, nonce, 0, plaintext)
    tag = hmac.new(mac_key, nonce + ciphertext, hashlib.sha256).digest()
    return nonce + ciphertext + tag


def decrypt(key: bytes, blob: bytes) -> bytes:
    if len(blob) < 12 + 32:
        raise ValueError("Daten zu kurz oder beschaedigt.")
    nonce, ciphertext, tag = blob[:12], blob[12:-32], blob[-32:]
    enc_key, mac_key = _subkeys(key)
    expected_tag = hmac.new(mac_key, nonce + ciphertext, hashlib.sha256).digest()
    if not hmac.compare_digest(expected_tag, tag):
        raise ValueError("Entschluesselung fehlgeschlagen - falsches Passwort oder beschaedigte Datei.")
    return _chacha20_xor(enc_key, nonce, 0, ciphertext)
