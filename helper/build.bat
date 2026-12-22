@echo off
rem Builds the Media Suite helper with the C# compiler that ships with Windows (.NET Framework 4.x). No SDK needed.
rem   build.bat 1.0.12   ->  out\MediaSuiteHelper.exe and out\Tests.exe
setlocal
set VER=%~1
if "%VER%"=="" set VER=1.0.0
set CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe
if not exist "%CSC%" set CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe
cd /d "%~dp0"
if not exist out mkdir out

> out\Version.cs echo using System.Reflection;
>> out\Version.cs echo [assembly: AssemblyTitle("HFS Media Suite helper")]
>> out\Version.cs echo [assembly: AssemblyProduct("HFS Media Suite")]
>> out\Version.cs echo [assembly: AssemblyVersion("%VER%.0")]
>> out\Version.cs echo [assembly: AssemblyFileVersion("%VER%.0")]
>> out\Version.cs echo namespace MediaSuiteHelper { static partial class Program { public const string Version = "%VER%"; } }

set REFS=/r:System.dll /r:System.Core.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll /r:System.Security.dll
set COMMON=/nologo /optimize+ /langversion:5 /codepage:65001 /resource:web\remote.html,remote.html /resource:app.ico,app.ico %REFS%

"%CSC%" %COMMON% /target:winexe /win32manifest:app.manifest /win32icon:app.ico /out:out\MediaSuiteHelper.exe src\*.cs out\Version.cs
if errorlevel 1 exit /b 1
"%CSC%" %COMMON% /target:exe /main:MediaSuiteHelper.Tests.TestMain /out:out\Tests.exe src\*.cs tests\*.cs out\Version.cs
if errorlevel 1 exit /b 1
echo built %VER%
