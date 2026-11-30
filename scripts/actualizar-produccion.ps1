[CmdletBinding(DefaultParameterSetName='Check')]
param(
    [Parameter(ParameterSetName='Check')][switch]$Check,
    [Parameter(Mandatory, ParameterSetName='DryRun')][switch]$DryRun,
    [Parameter(Mandatory, ParameterSetName='Apply')][switch]$Apply,
    [Parameter(Mandatory, ParameterSetName='Recover')][switch]$Recover,
    [Parameter(Mandatory, ParameterSetName='Check')]
    [Parameter(Mandatory, ParameterSetName='DryRun')]
    [Parameter(Mandatory, ParameterSetName='Apply')]
    [string]$Candidato,
    [Parameter(Mandatory, ParameterSetName='DryRun')]
    [Parameter(ParameterSetName='Check')]
    [string]$Copia,
    [Parameter(Mandatory, ParameterSetName='Apply')]
    [Parameter(Mandatory, ParameterSetName='Recover')]
    [string]$Confirmar,
    [string]$Instalacion
)
$ErrorActionPreference = 'Stop'
$modo = $PSCmdlet.ParameterSetName
if (-not $Instalacion) { $Instalacion = Split-Path -Parent $PSScriptRoot }
# Los placeholders preservan la posición en Windows PowerShell 5.1.
if (-not $Candidato) { $Candidato = '-' }
if (-not $Copia) { $Copia = '-' }
if (-not $Confirmar) { $Confirmar = '-' }
& node (Join-Path $PSScriptRoot 'actualizar-produccion.js') $modo $Instalacion $Candidato $Copia $Confirmar
exit $LASTEXITCODE
