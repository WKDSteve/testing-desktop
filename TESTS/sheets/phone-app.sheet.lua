-- The hand walk through testing mobil on a paired phone (docs/MOBILE.md, "What it does, and what it never does" and
-- "Notices"): the fleet and the red cases, a notice when a main turns red, the rerun of the failed jobs. It needs the
-- phone, a red main and a UnifiedPush distributor, so a person. The sheet asks. The launcher icon has its own sheet
-- (android-launcher-icon).
--   testing sheets step phone-app
return {
  id = "testing-desktop.phone-app",
  feature = "testing-desktop.phone-app",
  title = "testing mobil: the fleet and red cases on the phone, a notice when a main turns red, rerun failed jobs",
  task = "testing-desktop/manual-blaetter-install-hub-tile-phone-pairing-phone-app",
  engine = "manual",
  steps = {
    { ask = "The phone is paired with the level trigger and has a screen lock (sheet phone-pairing)?" },
    { ask = "The app shows the fleet as the page of the PC does: the same repositories, the red ones first?" },
    { ask = "A red repository opens with its red cases and their output, readable without zooming?" },
    {
      ask = "Settings, Notices, Tell me when a main turns red, with Sunup or ntfy on the phone: the app says notices are on?",
    },
    { ask = "A main turns red (a push that fails its CI): a notice comes that says so, and nothing more?" },
    {
      ask = "Rerun the failed jobs of that run: the app asks for the fingerprint or the screen lock, and the jobs start"
        .. " again on GitHub?",
    },
    {
      ask = "The app offers no stepped sheet, no run of a suite or a file and no release for the runner"
        .. " (they stay on the PC)?",
    },
  },
}
