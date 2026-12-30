using Azure.Storage.Blobs;
using Azure.Storage.Blobs.Models;

namespace Example.Media;

public sealed class AvatarStore
{
    private readonly BlobContainerClient _container;

    public AvatarStore(string connection)
    {
        _container = new BlobContainerClient(connection, "avatars");
        _container.CreateIfNotExists(PublicAccessType.BlobContainer);
    }
}
