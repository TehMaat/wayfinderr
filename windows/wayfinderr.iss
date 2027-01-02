; The installer of Wayfinderr for Windows (issue #199), compiled by build.ps1, which passes AppVersion
; and Stage (the folder with the files). The services and the settings are the work of setup.ps1.
;
; Without questions, as in the tests:
;   Wayfinderr-Setup.exe /VERYSILENT /SUPPRESSMSGBOXES /DATADIR=D:\Wayfinderr

[Setup]
AppId={{6E0B9B0E-0C5B-4E0C-9D0B-5B1F6C2D7A11}
AppName=Wayfinderr
AppVersion={#AppVersion}
AppPublisher=TehMaat
AppPublisherURL=https://github.com/TehMaat/wayfinderr
DefaultDirName={autopf}\Wayfinderr
DisableProgramGroupPage=yes
DisableDirPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
OutputBaseFilename=Wayfinderr-Setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
; setup.ps1 stops the services
CloseApplications=no
UninstallDisplayName=Wayfinderr

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "it"; MessagesFile: "compiler:Languages\Italian.isl"

[CustomMessages]
en.DataTitle=Folder of the films
it.DataTitle=Cartella dei film
en.DataDescription=Where should Wayfinderr keep the films?
it.DataDescription=Dove deve tenere i film Wayfinderr?
en.DataText=Choose a folder on the disk with the most free space. The downloads, the rips and the merged films go in it, each in a folder of its own. They are never deleted when Wayfinderr is uninstalled.
it.DataText=Scegli una cartella sul disco con più spazio libero. Dentro ci vanno i download, i rip e i film uniti, ognuno nella sua cartella. Non vengono mai cancellati quando disinstalli Wayfinderr.
en.DataRoot=Choose a folder, not a whole disk: for example %1Wayfinderr
it.DataRoot=Scegli una cartella, non un disco intero: per esempio %1Wayfinderr
en.Starting=Starting Wayfinderr...
it.Starting=Avvio di Wayfinderr...
en.Failed=Wayfinderr could not be started. What happened is in %1
it.Failed=Wayfinderr non è partito. Cosa è successo è scritto in %1
en.StopFailed=The running Wayfinderr could not be stopped. What happened is in %1
it.StopFailed=Non riesco a fermare Wayfinderr. Cosa è successo è scritto in %1
en.Code=To create your account, Wayfinderr asks for this code:
it.Code=Per creare il tuo account, Wayfinderr chiede questo codice:
en.Open=Open Wayfinderr
it.Open=Apri Wayfinderr

[InstallDelete]
; The files of the version before: one no longer used must not stay
Type: filesandordirs; Name: "{app}\backend"
Type: filesandordirs; Name: "{app}\frontend"
Type: filesandordirs; Name: "{app}\dyadrr"
Type: filesandordirs; Name: "{app}\tools"
Type: filesandordirs; Name: "{app}\licenses"

[Files]
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[INI]
Filename: "{app}\Wayfinderr.url"; Section: "InternetShortcut"; Key: "URL"; String: "http://localhost:3000"

[Icons]
Name: "{autoprograms}\Wayfinderr"; Filename: "{app}\Wayfinderr.url"
Name: "{autodesktop}\Wayfinderr"; Filename: "{app}\Wayfinderr.url"

[Run]
Filename: "http://localhost:3000"; Description: "{cm:Open}"; Flags: postinstall shellexec nowait skipifsilent

[UninstallRun]
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\services\setup.ps1"" uninstall"; Flags: runhidden waituntilterminated; RunOnceId: "services"

[UninstallDelete]
Type: files; Name: "{app}\Wayfinderr.url"

[Code]
var
  DataPage: TInputDirWizardPage;
  Started: Boolean;

function HomeFile(const Name: String): String;
begin
  Result := ExpandConstant('{commonappdata}\Wayfinderr\') + Name;
end;

function Installed: Boolean;
begin
  Result := FileExists(HomeFile('.env'));
end;

function RunSetup(const Arguments: String): Boolean;
var
  Code: Integer;
begin
  Result := Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    '-NoProfile -ExecutionPolicy Bypass -File "' + ExpandConstant('{app}\services\setup.ps1') + '" ' + Arguments,
    '', SW_HIDE, ewWaitUntilTerminated, Code) and (Code = 0);
end;

procedure InitializeWizard;
var
  Folder: String;
begin
  DataPage := CreateInputDirPage(wpWelcome, CustomMessage('DataTitle'), CustomMessage('DataDescription'), CustomMessage('DataText'), False, 'Wayfinderr');
  DataPage.Add('');
  Folder := ExpandConstant('{param:DATADIR|}');
  if Folder = '' then
    if DirExists('D:\') then Folder := 'D:\Wayfinderr' else Folder := ExpandConstant('{sd}\Wayfinderr');
  DataPage.Values[0] := Folder;
end;

{ An update keeps the folder it has }
function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := (PageID = DataPage.ID) and Installed;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if (CurPageID = DataPage.ID) and (Length(RemoveBackslash(DataPage.Values[0])) <= 3) then
  begin
    SuppressibleMsgBox(FmtMessage(CustomMessage('DataRoot'), [AddBackslash(ExtractFileDrive(DataPage.Values[0]))]), mbError, MB_OK, IDOK);
    Result := False;
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if FileExists(ExpandConstant('{app}\services\setup.ps1')) and not RunSetup('stop') then
    Result := FmtMessage(CustomMessage('StopFailed'), [HomeFile('setup.log')]);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Arguments: String;
begin
  if CurStep <> ssPostInstall then Exit;
  WizardForm.StatusLabel.Caption := CustomMessage('Starting');
  Arguments := 'install';
  if not Installed then Arguments := Arguments + ' -DataDir "' + RemoveBackslash(DataPage.Values[0]) + '"';
  Started := RunSetup(Arguments);
  if not Started then
    SuppressibleMsgBox(FmtMessage(CustomMessage('Failed'), [HomeFile('setup.log')]), mbError, MB_OK, IDOK);
end;

{ For who runs the installer without a window }
function GetCustomSetupExitCode: Integer;
begin
  if Started then Result := 0 else Result := 10;
end;

procedure CurPageChanged(CurPageID: Integer);
var
  Lines: TArrayOfString;
  I: Integer;
begin
  if (CurPageID <> wpFinished) or not LoadStringsFromFile(HomeFile('.env'), Lines) then Exit;
  { Once the account exists the code is of no use: an update does not show it }
  if FileExists(HomeFile('data\installed.txt')) then Exit;
  for I := 0 to GetArrayLength(Lines) - 1 do
    if Pos('WAYFINDERR_SETUP_CODE=', Lines[I]) = 1 then
      WizardForm.FinishedLabel.Caption := WizardForm.FinishedLabel.Caption + #13#10#13#10 + CustomMessage('Code') + #13#10 + Copy(Lines[I], 23, 100);
  SaveStringToFile(HomeFile('data\installed.txt'), '{#AppVersion}', False);
end;
