$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $root 'desktop\ClipForgeLauncher.cs'
$icon = Join-Path $root 'desktop\clipforge.ico'
$output = Join-Path $root 'ClipForge.exe'

if (-not (Test-Path $source)) {
  throw "Launcher source not found: $source"
}

if (-not (Test-Path $icon)) {
  Add-Type -AssemblyName System.Drawing
  $size = 256
  $bmp = New-Object System.Drawing.Bitmap -ArgumentList $size, $size
  $graphics = [System.Drawing.Graphics]::FromImage($bmp)
  $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $rect = New-Object System.Drawing.Rectangle -ArgumentList 0, 0, $size, $size
  $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush -ArgumentList $rect, ([System.Drawing.Color]::FromArgb(124, 92, 255)), ([System.Drawing.Color]::FromArgb(236, 72, 153)), 45.0
  $graphics.FillRectangle($brush, $rect)
  $font = New-Object System.Drawing.Font -ArgumentList 'Segoe UI', 92, ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
  $format = New-Object System.Drawing.StringFormat
  $format.Alignment = [System.Drawing.StringAlignment]::Center
  $format.LineAlignment = [System.Drawing.StringAlignment]::Center
  $textRect = [System.Drawing.RectangleF]::new(0, 0, $size, $size)
  $graphics.DrawString('CF', $font, [System.Drawing.Brushes]::White, $textRect, $format)
  $graphics.Dispose()
  $brush.Dispose()

  $pngPath = Join-Path $root 'desktop\clipforge.png'
  $bmp.Save($pngPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()

  $png = [System.IO.File]::ReadAllBytes($pngPath)
  $stream = New-Object System.IO.MemoryStream
  $writer = New-Object System.IO.BinaryWriter -ArgumentList $stream
  $writer.Write([UInt16]0)
  $writer.Write([UInt16]1)
  $writer.Write([UInt16]1)
  $writer.Write([Byte]0)
  $writer.Write([Byte]0)
  $writer.Write([Byte]0)
  $writer.Write([Byte]0)
  $writer.Write([UInt16]1)
  $writer.Write([UInt16]32)
  $writer.Write([UInt32]$png.Length)
  $writer.Write([UInt32]22)
  $writer.Write($png)
  $writer.Flush()
  [System.IO.File]::WriteAllBytes($icon, $stream.ToArray())
  $writer.Dispose()
  $stream.Dispose()
  Remove-Item $pngPath -Force -ErrorAction SilentlyContinue
  Write-Host "Generated icon: $icon"
}

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) {
  $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
if (-not (Test-Path $csc)) {
  throw 'The .NET Framework C# compiler (csc.exe) was not found.'
}

& $csc /nologo /target:winexe /platform:anycpu /optimize+ "/out:$output" "/win32icon:$icon" /r:System.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll $source
if ($LASTEXITCODE -ne 0) {
  throw "csc.exe failed with exit code $LASTEXITCODE"
}

Write-Host "Built: $output"
