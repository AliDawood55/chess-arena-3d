using System.Diagnostics;
using System.Net;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.StaticFiles;

if (args.Length > 1 || (args.Length == 1 && args[0] != "--no-browser"))
    throw new ArgumentException("Only --no-browser is supported.");
var root = Path.Combine(AppContext.BaseDirectory, "www");
if (!Directory.Exists(root) || (File.GetAttributes(root) & FileAttributes.ReparsePoint) != 0)
    throw new IOException("Extract the complete Royal Arena ZIP before launching.");

// Only the reviewed offline web inventory is served. No file path is ever
// constructed from a request, no API or directory listing is exposed.
var allowed = new Regex(@"^/(?:index\.html|court\.webp|assets/[A-Za-z0-9_.-]+\.(?:js|css)|icons/(?:apple-touch-icon|icon-192|icon-512|maskable-512)\.png|models/royal/(?:manifest\.json|(?:board|hall|[wb][prnbqk])\.glb))$", RegexOptions.CultureInvariant);
var inventory = new Dictionary<string, string>(StringComparer.Ordinal);
var enumeration = new EnumerationOptions { RecurseSubdirectories = true, AttributesToSkip = FileAttributes.ReparsePoint };
foreach (var file in Directory.EnumerateFiles(root, "*", enumeration))
{
    var key = "/" + Path.GetRelativePath(root, file).Replace('\\', '/');
    if (!allowed.IsMatch(key))
        throw new IOException("Unexpected offline asset.");
    inventory.Add(key, file);
}
if (!inventory.ContainsKey("/index.html") || !inventory.ContainsKey("/models/royal/board.glb"))
    throw new IOException("Offline bundle is incomplete.");
var builder = WebApplication.CreateSlimBuilder(new WebApplicationOptions
{
    Args = Array.Empty<string>(),
    ContentRootPath = AppContext.BaseDirectory,
    WebRootPath = root,
    EnvironmentName = "Production"
});
builder.Configuration.Sources.Clear();
builder.WebHost.ConfigureKestrel(options =>
{
    options.AddServerHeader = false;
    options.Listen(IPAddress.Loopback, 0);
    options.Limits.MaxRequestBodySize = 0;
    options.Limits.RequestHeadersTimeout = TimeSpan.FromSeconds(10);
    options.Limits.KeepAliveTimeout = TimeSpan.FromSeconds(30);
});
builder.Logging.ClearProviders();
await using var app = builder.Build();
var types = new FileExtensionContentTypeProvider();
types.Mappings[".glb"] = "model/gltf-binary";
types.Mappings[".js"] = "text/javascript; charset=utf-8";
types.Mappings[".webp"] = "image/webp";
app.Run(async context =>
{
    var request = context.Request;
    var response = context.Response;
    response.Headers["Cache-Control"] = "no-store";
    response.Headers["X-Content-Type-Options"] = "nosniff";
    response.Headers["X-Frame-Options"] = "DENY";
    response.Headers["Referrer-Policy"] = "no-referrer";
    response.Headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()";
    response.Headers["Content-Security-Policy"] = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' blob:; img-src 'self' data: blob:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'";
    if (!string.Equals(request.Host.Host, "127.0.0.1", StringComparison.Ordinal) || request.Host.Port != context.Connection.LocalPort)
    {
        response.StatusCode = 400;
        return;
    }
    if ((!HttpMethods.IsGet(request.Method) && !HttpMethods.IsHead(request.Method)) ||
        request.ContentLength.GetValueOrDefault() != 0 || request.Headers.ContainsKey("Transfer-Encoding"))
    {
        response.Headers["Allow"] = "GET, HEAD";
        response.StatusCode = 405;
        return;
    }
    var path = request.Path.Value == "/" ? "/index.html" : request.Path.Value ?? "";
    if (!inventory.TryGetValue(path, out var file))
    {
        response.StatusCode = 404;
        return;
    }
    response.ContentType = types.TryGetContentType(file, out var mime) ? mime : "application/octet-stream";
    response.ContentLength = new FileInfo(file).Length;
    if (HttpMethods.IsGet(request.Method))
        await response.SendFileAsync(file, context.RequestAborted);
});
await app.StartAsync();
var origin = app.Urls.Single();
Console.WriteLine("Royal Arena - offline testing preview");
Console.WriteLine("ARENA_URL=" + origin);
Console.WriteLine("Keep this window open while playing. Press Ctrl+C to stop.");
if (args.Length == 0)
{
    try { Process.Start(new ProcessStartInfo(origin) { UseShellExecute = true }); }
    catch { Console.WriteLine("Open the local address above in your browser."); }
}
await app.WaitForShutdownAsync();
