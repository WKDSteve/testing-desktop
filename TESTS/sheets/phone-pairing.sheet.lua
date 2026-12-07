-- The hand walk through pairing testing mobil (docs/MOBILE.md, "Pairing, levels, losing the phone"): the QR code of
-- testing-hub phone pair, the list, the level trigger and the revoke. It needs the phone with the app and a way to the
-- hub (Tailscale Serve or a tunnel), so a person. The sheet asks.
--   testing sheets step phone-pairing
return {
  id = "testing-desktop.phone-pairing",
  feature = "testing-desktop.phone-pairing",
  title = "testing-desktop: pair testing mobil by a QR code, list the phones, set their level, revoke one",
  task = "testing-desktop/manual-blaetter-install-hub-tile-phone-pairing-phone-app",
  engine = "manual",
  steps = {
    {
      ask = "The hub runs on the private PC and the phone reaches it (Tailscale Serve with tailnet_name, or the SSH"
        .. " tunnel; docs/MOBILE.md, The three ways)?",
    },
    {
      ask = "testing-hub phone pair shows the code black on white in the terminal and in a window, and ends after 60 s"
        .. " if nobody scans it?",
    },
    { ask = "testing-hub phone pair again, scanned with the app: the phone is paired and shows the fleet?" },
    { ask = "testing-hub phone list names the phone with its id, its name and the level read?" },
    {
      ask = "With the level read the app offers no rerun; after testing-hub phone level <id> trigger it offers one"
        .. " and asks for the fingerprint or the screen lock first?",
    },
    { ask = "testing-hub phone revoke <id>: the app loses its session at once and asks to pair again?" },
  },
}
