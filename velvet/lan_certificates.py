"""Issue a local HTTPS identity without retaining the certificate signing key."""

from datetime import datetime, timedelta, timezone
import base64
from ipaddress import IPv4Address, IPv4Network
import io
from pathlib import Path
import ssl
import tempfile


def server_context():
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    return context


def issue(address):
    try:
        from cryptography import x509
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import ec
        from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID
    except ImportError as error:
        raise ValueError('请先安装局域网依赖 requirements-lan.txt') from error

    ip = IPv4Address(address)
    now = datetime.now(timezone.utc)
    expiry = now + timedelta(days=90)
    root_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, 'Velvet ' + str(ip) + ' Local CA')])
    leaf_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, str(ip))])
    signer = ec.generate_private_key(ec.SECP256R1())
    leaf_key = ec.generate_private_key(ec.SECP256R1())

    def builder(subject, key):
        return (x509.CertificateBuilder().subject_name(subject).issuer_name(root_name)
                .public_key(key.public_key()).serial_number(x509.random_serial_number())
                .not_valid_before(now - timedelta(minutes=10)).not_valid_after(expiry)
                .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), critical=False)
                .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(signer.public_key()), critical=False))

    root = (
        builder(root_name, signer)
        .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
        .add_extension(x509.KeyUsage(False, False, False, False, False, True, True, False, False), critical=True)
        .add_extension(x509.NameConstraints([x509.IPAddress(IPv4Network(f'{ip}/32'))], None), critical=True)
        .sign(signer, hashes.SHA256())
    )
    leaf = (
        builder(leaf_name, leaf_key)
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ip)]), critical=False)
        .add_extension(x509.KeyUsage(True, False, False, False, False, False, False, False, False), critical=True)
        .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
        .sign(signer, hashes.SHA256())
    )
    return {
        'certificate': leaf.public_bytes(serialization.Encoding.PEM).decode('ascii'),
        'key': leaf_key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                      serialization.NoEncryption()).decode('ascii'),
        'authority': base64.b64encode(root.public_bytes(serialization.Encoding.DER)).decode('ascii'),
        'expires': expiry.timestamp(),
    }


def load_identity(identity):
    expires = float(identity['expires'])
    if not datetime.now(timezone.utc).timestamp() < expires:
        raise ValueError('HTTPS 证书已过期，请重新启用并在客户端信任新证书。')
    context = server_context()
    with tempfile.TemporaryDirectory(prefix='velvet-lan-tls-') as directory:
        certificate = Path(directory) / 'certificate.pem'
        key = Path(directory) / 'key.pem'
        certificate.write_bytes(identity['certificate'].encode('ascii'))
        key.write_bytes(identity['key'].encode('ascii'))
        context.load_cert_chain(certificate, key)
    return context, base64.b64decode(identity['authority'], validate=True), expires


def address_qr(address):
    from qrcode import make
    from qrcode.image.svg import SvgPathImage

    output = io.BytesIO()
    make(address, image_factory=SvgPathImage).save(output)
    return output.getvalue()
