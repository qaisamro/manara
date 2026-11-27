param(
    [ValidateSet('Setup','Start','Stop','Demo','Health','Backup')][string]$Action='Start',
    [int]$ApiPort=8000, [int]$WebPort=5173, [switch]$NoBrowser, [switch]$Lan
)
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $root
$backend=Join-Path $root 'backend'
$state=Join-Path $root '.tools\services'
New-Item -ItemType Directory -Path $state -Force | Out-Null
$stateFile=Join-Path $state "services-$WebPort.json"
$php=(Get-Command php.exe).Source
$api="http://127.0.0.1:$ApiPort"
$web="http://127.0.0.1:$WebPort"
$db=if($env:DB_DATABASE){$env:DB_DATABASE}else{Join-Path $backend 'database\database.sqlite'}

foreach($tool in @('poppler','tesseract')){
    $pattern=if($tool -eq 'poppler'){'pdftotext.exe'}else{'tesseract.exe'}
    $binary=Get-ChildItem (Join-Path $root ".tools\$tool") -Recurse -Filter $pattern -ErrorAction SilentlyContinue | Select-Object -First 1
    if($binary){$env:Path=$binary.DirectoryName+';'+$env:Path}
}
function Checked([scriptblock]$Command){
    & $Command
    if($LASTEXITCODE -ne 0){throw "Command failed (exit $LASTEXITCODE)."}
}
function Healthy([string]$Url){
    try{return (Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200}catch{return $false}
}
function PortInUse([int]$Port){
    $connection=New-Object System.Net.Sockets.TcpClient
    try {
        $connection.Connect('127.0.0.1',$Port)
        return $true
    } catch [System.Net.Sockets.SocketException] {
        return $false
    } finally {
        $connection.Dispose()
    }
}
function Owned($record){
    $proc=Get-Process -Id $record.id -ErrorAction SilentlyContinue
    if($proc -and $proc.Path -eq $record.path -and $proc.StartTime.ToUniversalTime().Ticks.ToString() -eq $record.ticks){return $proc}
}
$records=if(Test-Path $stateFile){@(Get-Content -Raw $stateFile | ConvertFrom-Json)}else{@()}
switch($Action){
    'Stop' {
        foreach($record in $records){
            $proc=Owned $record
            if($proc){
                Stop-Process -Id $proc.Id
                Wait-Process -Id $proc.Id -Timeout 8 -ErrorAction SilentlyContinue
            }
        }
        if(Test-Path $stateFile){Remove-Item -LiteralPath $stateFile}
        return
    }
    'Health' {
        [ordered]@{api=(Healthy "$api/up");web=(Healthy $web);queue=[bool]($records | Where-Object {$_.name -eq 'queue' -and (Owned $_)})} | ConvertTo-Json
        return
    }
    'Backup' {
        $destination=Join-Path $root '.tools\backups'
        New-Item $destination -ItemType Directory -Force | Out-Null
        $stamp=Get-Date -Format yyyyMMdd-HHmmss-fff
        if(Test-Path $db){
            $copy=Join-Path $destination "database-$stamp.sqlite"
            Checked { & $php (Join-Path $PSScriptRoot 'backup-database.php') $db $copy }
        }
        Checked { tar.exe -czf (Join-Path $destination "source-$stamp.tar.gz") '--exclude=backend/vendor' '--exclude=backend/storage/logs' '--exclude=backend/.env' '--exclude=backend/database/*.sqlite*' backend src public e2e scripts *.md *.json *.ts *.html *.bat .env.example .gitignore }
        Write-Output $destination
        return
    }
    'Setup' {
        Push-Location $backend
        try{
            Checked { composer install --no-interaction }
            if(!(Test-Path .env)){Copy-Item .env.example .env; Checked { & $php artisan key:generate }}
            if(!(Test-Path $db)){New-Item -ItemType File $db | Out-Null}
            Checked { & $php artisan migrate --seed --force }
        }finally{Pop-Location}
        Checked { npm.cmd ci }
        Checked { npm.cmd run build }
        return
    }
}
if(($records | Where-Object {Owned $_}) -or (PortInUse $ApiPort) -or (PortInUse $WebPort)){
    throw 'Ports already in use. Run stop.bat or pass -ApiPort and -WebPort.'
}
if(!(Test-Path $db) -or !(Test-Path (Join-Path $backend 'vendor\autoload.php')) -or !(Test-Path (Join-Path $root 'dist\index.html'))){throw 'Run setup.bat first.'}
$env:MANARA_FORCE_DEMO=if($Action -eq 'Demo'){'true'}else{'false'}
$env:MANARA_BACKEND_ORIGIN=$api
Push-Location $backend
try{Checked { & $php artisan migrate --force }}finally{Pop-Location}
$started=New-Object System.Collections.Generic.List[object]
function Launch([string]$Name,[string]$Executable,[string[]]$Arguments,[string]$Directory){
    $options=@{FilePath=$Executable;ArgumentList=$Arguments;WorkingDirectory=$Directory;WindowStyle='Hidden';PassThru=$true;RedirectStandardOutput=(Join-Path $state "$Name-$WebPort.out.log");RedirectStandardError=(Join-Path $state "$Name-$WebPort.err.log")}
    $proc=Start-Process @options
    $started.Add([ordered]@{name=$Name;id=$proc.Id;path=$Executable;ticks=$proc.StartTime.ToUniversalTime().Ticks.ToString()})
    ConvertTo-Json -InputObject $started.ToArray() | Set-Content -Encoding UTF8 $stateFile
}
try{
    Launch 'api' $php @('-d','opcache.enable=0','-S',"127.0.0.1:$ApiPort",'-t','public','public/index.php') $backend
    Launch 'queue' $php @('artisan','queue:work','database','--sleep=1','--tries=2','--timeout=360') $backend
    Launch 'scheduler' $php @('artisan','schedule:work') $backend
    Launch 'web' (Get-Command node.exe).Source @('node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port',[string]$WebPort) $root
    if($Lan){
        $env:MANARA_LAN_ROOT=(Join-Path $root 'dist').Replace('\','/')
        $env:MANARA_LAN_API=$api
        $env:MANARA_CADDY_STORAGE=(Join-Path $root '.tools/caddy/storage').Replace('\','/')
        $portableCaddy=Get-ChildItem (Join-Path $root '.tools/caddy') -Recurse -Filter caddy.exe -ErrorAction SilentlyContinue | Select-Object -First 1
        $caddy=if($portableCaddy){$portableCaddy.FullName}else{(Get-Command caddy.exe).Source}
        Launch 'caddy' $caddy @('run','--config','scripts/Caddyfile','--adapter','caddyfile') $root
    }
    $ready=$false
    foreach($attempt in 1..15){
        if((Healthy "$api/up") -and (Healthy $web)){$ready=$true;break}
        Start-Sleep -Milliseconds 450
    }
    if(!$ready){throw "Service startup failed. Inspect $state."}
    Write-Output $web
    if(!$NoBrowser){Start-Process $web}
}catch{
    foreach($record in $started){$proc=Owned $record;if($proc){Stop-Process -Id $proc.Id}}
    throw
}
