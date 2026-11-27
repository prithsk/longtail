# Longtail local server.
# Serves the "site" folder next to this script on http://localhost:<port>/ and nowhere else.
# Only GET and HEAD, only known game file types, and no path can leave the site folder.
# Close the window (or press Ctrl+C) to stop it.

$ErrorActionPreference = 'Stop'
# the prebuilt download keeps the game in .\site; a repo checkout serves ..\docs
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'site'))
if (-not (Test-Path -LiteralPath (Join-Path $root 'index.html'))) { $root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\docs')) }
if (-not (Test-Path -LiteralPath (Join-Path $root 'index.html'))) {
  Write-Host "Can't find the game: build it with npm run build, or use the prebuilt download."
  Read-Host 'Press Enter to close'
  exit 1
}

$types = @{
  '.html'  = 'text/html; charset=utf-8'
  '.js'    = 'text/javascript; charset=utf-8'
  '.json'  = 'application/json; charset=utf-8'
  '.css'   = 'text/css; charset=utf-8'
  '.woff2' = 'font/woff2'
  '.txt'   = 'text/plain; charset=utf-8'
}
$csp = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
       "img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; " +
       "base-uri 'none'; frame-ancestors 'none'; form-action 'none'"

# The localhost prefix makes Windows accept only requests addressed to localhost on this machine.
$listener = $null
foreach ($p in 8000..8010) {
  $l = New-Object System.Net.HttpListener
  $l.Prefixes.Add("http://localhost:$p/")
  try { $l.Start(); $listener = $l; $port = $p; break } catch { $l.Close() }
}
if (-not $listener) {
  Write-Host 'Ports 8000 to 8010 are all busy.'
  Read-Host 'Press Enter to close'
  exit 1
}

$url = "http://localhost:$port/"
Write-Host ''
Write-Host "  Longtail is running at $url"
Write-Host '  Keep this window open while you play. Close it to stop.'
Write-Host ''
Start-Process $url

$sep = [IO.Path]::DirectorySeparatorChar
while ($listener.IsListening) {
  try { $ctx = $listener.GetContext() } catch { break }
  $req = $ctx.Request
  $res = $ctx.Response
  try {
    $res.Headers['X-Content-Type-Options'] = 'nosniff'
    $res.Headers['Content-Security-Policy'] = $csp
    $res.Headers['Referrer-Policy'] = 'no-referrer'
    $res.Headers['Cache-Control'] = 'no-cache'
    if ($req.HttpMethod -ne 'GET' -and $req.HttpMethod -ne 'HEAD') { $res.StatusCode = 405; continue }

    $rel = [Uri]::UnescapeDataString($req.Url.AbsolutePath).TrimStart('/').Replace('/', $sep)
    if ($rel -eq '') { $rel = 'index.html' }
    if ($rel.Contains(':') -or $rel.StartsWith($sep)) { $res.StatusCode = 404; continue }
    $full = [IO.Path]::GetFullPath([IO.Path]::Combine($root, $rel))
    if (-not $full.StartsWith($root + $sep, [StringComparison]::OrdinalIgnoreCase)) { $res.StatusCode = 404; continue }
    if (-not (Test-Path -LiteralPath $full -PathType Leaf)) { $res.StatusCode = 404; continue }
    $ext = [IO.Path]::GetExtension($full).ToLowerInvariant()
    if (-not $types.ContainsKey($ext)) { $res.StatusCode = 404; continue }

    $bytes = [IO.File]::ReadAllBytes($full)
    $res.ContentType = $types[$ext]
    $res.ContentLength64 = $bytes.Length
    if ($req.HttpMethod -eq 'GET') { $res.OutputStream.Write($bytes, 0, $bytes.Length) }
  } catch {
    try { $res.StatusCode = 500 } catch {}
  } finally {
    try { $res.Close() } catch {}
  }
}
