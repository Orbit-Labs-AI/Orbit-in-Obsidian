export const MAC_OCR_SCRIPT = String.raw`ObjC.import('Foundation');
ObjC.import('Vision');
function run(argv) {
  const folder = $.NSFileManager.defaultManager.currentDirectoryPath.js;
  const url = $.NSURL.fileURLWithPath(folder + "/" + argv[0]);
  const req = $.VNRecognizeTextRequest.alloc.init;
  req.recognitionLevel = 0;
  req.usesLanguageCorrection = true;
  const want = ['zh-Hans', 'en-US'];
  const supported = $.VNRecognizeTextRequest.supportedRecognitionLanguagesForTextRecognitionLevelRevisionError(0, req.revision, Ref());
  const have = [];
  if (supported) for (let i = 0; i < supported.count; i++) have.push(supported.objectAtIndex(i).js);
  const langs = want.filter(l => have.indexOf(l) >= 0);
  req.recognitionLanguages = langs.length ? langs : ['en-US'];
  try { req.automaticallyDetectsLanguage = true; } catch (e) {}
  const handler = $.VNImageRequestHandler.alloc.initWithURLOptions(url, $.NSDictionary.dictionary);
  const err = Ref();
  if (!handler.performRequestsError($.NSArray.arrayWithObject(req), err)) {
    throw new Error(err[0] && err[0].localizedDescription ? err[0].localizedDescription.js : 'ocr failed');
  }
  const lines = [];
  if (req.results) for (let i = 0; i < req.results.count; i++) {
    const c = req.results.objectAtIndex(i).topCandidates(1);
    if (c.count > 0) lines.push(c.objectAtIndex(0).string.js);
  }
  return lines.join("\n");
}
`;

export const WINDOWS_OCR_SCRIPT = String.raw`$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime] | Out-Null
[Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime] | Out-Null

function Wait-OrbitAsync($operation, [Type]$type) {
  $methods = @([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetGenericArguments().Count -eq 1 -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.FullName.StartsWith('Windows.Foundation.IAsyncOperation')
  })
  if ($methods.Count -lt 1) { throw 'AsTask missing' }
  $task = $methods[0].MakeGenericMethod($type).Invoke($null, @($operation))
  $task.Wait()
  return $task.Result
}

$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage((New-Object Windows.Globalization.Language -ArgumentList 'en-US')) }
if ($null -eq $engine) { exit 3 }

$fullPath = Join-Path (Get-Location).Path 'input.png'
$bytes = [System.IO.File]::ReadAllBytes($fullPath)
$memory = New-Object System.IO.MemoryStream -ArgumentList (,$bytes)
$stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($memory)
try {
  $decoder = Wait-OrbitAsync ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $width = [double]$decoder.PixelWidth
  $height = [double]$decoder.PixelHeight
  $limit = [double][Windows.Media.Ocr.OcrEngine]::MaxImageDimension
  $scale = 1.0
  if ($limit -gt 0 -and ($width -gt $limit -or $height -gt $limit)) { $scale = $limit / [Math]::Max($width, $height) }
  $transform = New-Object Windows.Graphics.Imaging.BitmapTransform
  $transform.ScaledWidth = [uint32][Math]::Max(1, [Math]::Floor($width * $scale))
  $transform.ScaledHeight = [uint32][Math]::Max(1, [Math]::Floor($height * $scale))
  $transform.InterpolationMode = [Windows.Graphics.Imaging.BitmapInterpolationMode]::Cubic
  $bitmap = Wait-OrbitAsync ($decoder.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore, $transform, [Windows.Graphics.Imaging.ExifOrientationMode]::RespectExifOrientation, [Windows.Graphics.Imaging.ColorManagementMode]::ColorManageToSRgb)) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $result = Wait-OrbitAsync ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $lines = @()
  foreach ($line in $result.Lines) { $lines += $line.Text }
  [Console]::Out.Write(($lines -join [char]10))
} finally {
  $stream.Dispose()
  $memory.Dispose()
}
`;
