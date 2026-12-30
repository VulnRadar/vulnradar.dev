using System.IO;
using System.Runtime.Serialization.Formatters.Binary;
using System.Web;

public class CartHandler : IHttpHandler
{
    public void ProcessRequest(HttpContext context)
    {
        var formatter = new BinaryFormatter();
        var cart = (Cart)formatter.Deserialize(context.Request.InputStream);
        context.Response.Write(cart.Total);
    }

    public bool IsReusable => false;
}
