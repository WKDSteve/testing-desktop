-- The hand walk through the install of testing-desktop (docs/USAGE.md, "Install"): the script of the rolling build,
-- the start with the login, the link, the uninstall. Only a person on a real profile can do it; a session never
-- installs (and on the workstation the native apps are not installed until they are released there). The sheet asks.
--   testing sheets step install
return {
  id = "testing-desktop.install",
  feature = "testing-desktop.install",
  title = "testing-desktop: install from the rolling build, start with the login, a link, and uninstall",
  task = "testing-desktop/manual-blaetter-install-hub-tile-phone-pairing-phone-app",
  engine = "manual",
  steps = {
    { ask = "This is the private PC, not the workstation (NVIM_MACHINE_ROLE empty or default)?" },
    {
      ask = "In PowerShell, not elevated: install.ps1 of the release latest is downloaded and run with"
        .. " -InstallArgs '--autostart','--shortcut' (docs/USAGE.md, Install)?",
    },
    {
      ask = "The script checked the program against SHA256SUMS, copied it to %LOCALAPPDATA%\\testing-desktop\\bin and"
        .. " ended with the whole call that starts it and whether that folder is on PATH?",
    },
    { ask = "The Start menu has the entry Testing, and it starts the hub and opens the page?" },
    {
      ask = "testing-hub autostart status says on, and the Options menu of the page shows Start with the login"
        .. " switched on?",
    },
    { ask = "After a sign-out and a new login the hub runs without a window, and testing-hub link prints a link?" },
    { ask = "uninstall.ps1 removes the program, the link and the login entry, and leaves config.json in place?" },
    { ask = "The repositories and the results of testing.nvim are untouched?" },
  },
}
