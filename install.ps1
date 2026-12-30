$ErrorActionPreference = 'Stop'
$config = spicetify -c
if ($LASTEXITCODE -ne 0 -or !$config) { throw 'Cannot locate Spicetify configuration.' }

$destination = Join-Path (Split-Path -Parent $config) 'CustomApps/playlistmatch'
New-Item -ItemType Directory -Force -Path $destination | Out-Null
foreach ($file in 'index.js', 'manifest.json', 'style.css', 'src') {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination $destination -Recurse -Force
}

$apps = spicetify config custom_apps
if ($LASTEXITCODE -ne 0) { throw 'Cannot read custom apps.' }
if ($apps -notcontains 'playlistmatch') {
    spicetify config custom_apps playlistmatch
    if ($LASTEXITCODE -ne 0) { throw 'Cannot register PlaylistMatch.' }
}
spicetify apply
if ($LASTEXITCODE -ne 0) { throw 'Spicetify apply failed.' }
