"""Print a PostgreSQL SCRAM-SHA-256 verifier for the password on standard input.

roles.sql sets the passwords from verifiers, so no password reaches the server. One trailing
newline is ignored. Runs on Python 3.9 or later without packages.
"""

import base64
import hashlib
import hmac
import os
import sys

ITERATIONS = 4096  # PostgreSQL's default scram_iterations
SALT_BYTES = 16


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode()


def verifier(password: bytes, salt: bytes, iterations: int = ITERATIONS) -> str:
    salted = hashlib.pbkdf2_hmac("sha256", password, salt, iterations)
    client_key = hmac.digest(salted, b"Client Key", "sha256")
    server_key = hmac.digest(salted, b"Server Key", "sha256")
    stored_key = hashlib.sha256(client_key).digest()
    return f"SCRAM-SHA-256${iterations}:{b64(salt)}${b64(stored_key)}:{b64(server_key)}"


def main() -> None:
    password = sys.stdin.buffer.read().removesuffix(b"\n")
    # PostgreSQL normalizes non-ASCII passwords with SASLprep before hashing and uses ASCII
    # ones as they are, so only ASCII passwords can be hashed here without it.
    if not password or not password.isascii():
        sys.exit("scram-verifier: expected a non-empty ASCII password on standard input")
    print(verifier(password, os.urandom(SALT_BYTES)))


if __name__ == "__main__":
    main()
