from typing import Protocol

from .config import Settings


class BlobStore(Protocol):
    def ensure_container(self) -> None: ...

    def upload(self, name: str, content: bytes, content_type: str) -> None: ...

    def download(self, name: str) -> bytes: ...

    def health(self) -> bool: ...


class AzureBlobStore:
    def __init__(self, service_client: object, container_name: str) -> None:
        self._service_client = service_client
        self._container_name = container_name

    def _container(self):
        return self._service_client.get_container_client(self._container_name)

    def ensure_container(self) -> None:
        from azure.core.exceptions import ResourceExistsError

        try:
            self._container().create_container()
        except ResourceExistsError:
            pass

    def upload(self, name: str, content: bytes, content_type: str) -> None:
        from azure.storage.blob import ContentSettings

        self._container().upload_blob(
            name, content, overwrite=True,
            content_settings=ContentSettings(content_type=content_type),
        )

    def download(self, name: str) -> bytes:
        return self._container().download_blob(name).readall()

    def health(self) -> bool:
        try:
            return self._container().exists()
        except Exception:
            return False


class MemoryBlobStore:
    def __init__(self) -> None:
        self.blobs: dict[str, bytes] = {}

    def upload(self, name: str, content: bytes, content_type: str) -> None:
        self.blobs[name] = content

    def download(self, name: str) -> bytes:
        return self.blobs[name]

    def health(self) -> bool:
        return True

    def ensure_container(self) -> None:
        pass


def create_blob_store(settings: Settings) -> BlobStore:
    from azure.storage.blob import BlobServiceClient

    if settings.is_development:
        client = BlobServiceClient.from_connection_string(
            settings.storage_connection_string
        )
        return AzureBlobStore(client, settings.storage_container_name)

    if not settings.storage_account_url:
        raise ValueError("STORAGE_ACCOUNT_URL is required outside development")
    from azure.identity import ManagedIdentityCredential

    client = BlobServiceClient(
        account_url=settings.storage_account_url,
        credential=ManagedIdentityCredential(),
    )
    return AzureBlobStore(client, settings.storage_container_name)
