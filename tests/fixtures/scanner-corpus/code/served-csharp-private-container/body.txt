using Azure.Storage.Blobs;
using Azure.Storage.Blobs.Models;

namespace Example.Media;

public sealed class InvoiceStore
{
    private readonly BlobContainerClient _container;

    public InvoiceStore(string connection)
    {
        _container = new BlobContainerClient(connection, "invoices");
        _container.CreateIfNotExists(PublicAccessType.None);
    }
}
