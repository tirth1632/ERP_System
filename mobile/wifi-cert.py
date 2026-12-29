"""Provision a Joyous-only Windows pairing CA and issue short-lived Wi-Fi certificates."""
import ctypes
import ipaddress
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

home = Path(os.environ["LOCALAPPDATA"]) / "Joyous" / "PhoneSync"
key_file = home / "issuer.dpapi"
public_file = home / "issuer.pem"
pem = serialization.Encoding.PEM


class Blob(ctypes.Structure):
    _fields_ = [("length", ctypes.c_uint32), ("ptr", ctypes.c_void_p)]


def protect(data, *, decrypt=False):
    buf = ctypes.create_string_buffer(data)
    source = Blob(len(data), ctypes.addressof(buf))
    result = Blob()
    api = ctypes.windll.crypt32
    operation = api.CryptUnprotectData if decrypt else api.CryptProtectData
    if not operation(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(result)):
        raise ctypes.WinError()
    try:
        return ctypes.string_at(result.ptr, result.length)
    finally:
        ctypes.windll.kernel32.LocalFree(ctypes.c_void_p(result.ptr))


def private_bytes(key):
    return key.private_bytes(pem, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())


def certificate(name, key, days, issuer=None):
    now = datetime.now(timezone.utc)
    subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, name)])
    return (x509.CertificateBuilder().subject_name(subject).issuer_name(issuer or subject)
            .public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now - timedelta(minutes=15)).not_valid_after(now + timedelta(days=days)))


def provision(output):
    home.mkdir(parents=True, exist_ok=True)
    if not key_file.exists() and not public_file.exists():
        key = ec.generate_private_key(ec.SECP256R1())
        cert = (certificate("Joyous phone sync", key, 3650)
                .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
                .add_extension(x509.KeyUsage(False, False, False, False, False, True, True, False, False), critical=True)
                .sign(key, hashes.SHA256()))
        with key_file.open("xb") as target:
            target.write(protect(private_bytes(key)))
        public_file.write_bytes(cert.public_bytes(pem))
    if not key_file.is_file():
        raise RuntimeError("Missing Joyous pairing key")
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(public_file.read_bytes())


def issue(address):
    ip = ipaddress.IPv4Address(address)
    if not ip.is_private or ip.is_unspecified or ip.is_link_local:
        raise ValueError("A local address is required")
    issuer = x509.load_pem_x509_certificate(public_file.read_bytes())
    signer = serialization.load_pem_private_key(protect(key_file.read_bytes(), decrypt=True), None)
    key = ec.generate_private_key(ec.SECP256R1())
    cert = (certificate(str(ip), key, 30, issuer.subject)
            .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
            .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ip)]), critical=False)
            .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
            .sign(signer, hashes.SHA256()))
    print(json.dumps({"cert": cert.public_bytes(pem).decode(), "key": private_bytes(key).decode()}))


if sys.argv[1] == "provision":
    provision(Path(sys.argv[2]))
elif sys.argv[1] == "issue":
    issue(sys.argv[2])
