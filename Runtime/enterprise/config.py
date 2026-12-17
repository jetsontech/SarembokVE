import os
from dataclasses import dataclass


DEVELOPMENT_MARKER = "development"


@dataclass(frozen=True)
class Settings:
    environment: str
    database_url: str
    jwt_secret: str
    storage_connection_string: str
    storage_account_url: str
    storage_container_name: str
    host: str
    port: int

    @classmethod
    def from_env(cls) -> "Settings":
        from dotenv import load_dotenv

        load_dotenv(override=False)
        environment = os.getenv("SAREMBOK_ENV", "")
        jwt_secret = os.getenv("JWT_SECRET", "")
        if environment == DEVELOPMENT_MARKER and not jwt_secret:
            jwt_secret = "local-development-secret-change-before-deploying"
        if len(jwt_secret.encode("utf-8")) < 32:
            raise ValueError("JWT_SECRET must contain at least 32 bytes")
        return cls(
            environment=environment,
            database_url=os.getenv(
                "DATABASE_URL",
                "postgresql://sarembok:sarembok@localhost:5432/sarembok",
            ),
            jwt_secret=jwt_secret,
            storage_connection_string=os.getenv(
                "STORAGE_CONNECTION_STRING", "UseDevelopmentStorage=true"
            ),
            storage_account_url=os.getenv("STORAGE_ACCOUNT_URL", ""),
            storage_container_name=os.getenv(
                "STORAGE_CONTAINER_NAME", "audit-exports"
            ),
            host=os.getenv("API_HOST", "0.0.0.0"),
            port=int(os.getenv("API_PORT", "8080")),
        )

    @property
    def is_development(self) -> bool:
        return self.environment == DEVELOPMENT_MARKER
