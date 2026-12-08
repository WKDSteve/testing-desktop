-- The hand walk through the tile Testing in hub-desktop (docs/USAGE.md: "In hub-desktop the app is the tile Testing",
-- and the switch Start with the login of its menu). It needs hub-desktop and an installed testing-desktop, so a person;
-- a session starts neither. The sheet asks.
--   testing sheets step hub-tile
return {
  id = "testing-desktop.hub-tile",
  feature = "testing-desktop.hub-tile",
  title = "testing-desktop: the tile Testing in hub-desktop starts the hub and opens it with one click",
  task = "testing-desktop/manual-blaetter-install-hub-tile-phone-pairing-phone-app",
  engine = "manual",
  steps = {
    { ask = "This is the private PC, not the workstation (NVIM_MACHINE_ROLE empty or default)?" },
    { ask = "testing-desktop is installed (sheet install) and its hub is stopped (testing-hub stop)?" },
    { ask = "hub-desktop shows the tile Testing with the icon of the family?" },
    { ask = "One click on the tile starts the hub and opens the page, paired, without a second click?" },
    { ask = "A second click while the hub runs opens the page again and starts no second hub?" },
    {
      ask = "The menu of the tile switches Start with the login, and the Options menu of the page and"
        .. " testing-hub autostart status show the same state right after?",
    },
  },
}
