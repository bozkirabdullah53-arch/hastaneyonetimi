import base64
import secrets
from pathlib import Path

target = Path(__file__).resolve().parents[1] / ".env.server.generated"
values = {
    "POSTGRES_DB": "hastane",
    "POSTGRES_USER": "hastane_owner",
    "POSTGRES_PASSWORD": secrets.token_urlsafe(40),
    "API_DB_USER": "hastane_runtime",
    "API_DB_PASSWORD": secrets.token_urlsafe(40),
    "DATABASE_URL": "postgres://hastane_runtime:pending@hospital-db:5432/hastane",
    "ACCESS_TOKEN_SECRET": secrets.token_urlsafe(64),
    "TOTP_ENCRYPTION_KEY": base64.b64encode(secrets.token_bytes(32)).decode(),
    "GLOBAL_ADMIN_EMAIL": "abdullahbozkir@gmail.com",
    "WEB_ORIGIN": "https://hastane.mesemtakip.tr:8443",
    "SMTP_HOST": "",
    "SMTP_PORT": "587",
    "SMTP_SECURE": "false",
    "SMTP_USER": "",
    "SMTP_PASSWORD": "",
    "SMTP_FROM": "",
}
values["DATABASE_URL"] = f"postgres://{values['API_DB_USER']}:{values['API_DB_PASSWORD']}@hospital-db:5432/hastane"
target.write_text("\n".join(f"{key}={value}" for key, value in values.items()) + "\n", encoding="utf-8")
print(target)
