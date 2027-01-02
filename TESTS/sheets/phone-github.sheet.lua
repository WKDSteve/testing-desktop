-- The hand walk through loading an export from GitHub on a phone (docs/MOBILE.md, "The ways to the data"): the real
-- GitHub, the Android Keystore and the storage of the WebView, which the browser test stands in for
-- (ui/e2e-web/mobile-github.spec.ts). It needs a phone and an account, so a person. The sheet asks.
--   testing sheets step phone-github
return {
  id = "testing-desktop.phone-github",
  feature = "testing-desktop.phone-github",
  title = "testing mobil: load an export from a repository on GitHub, without a PC",
  engine = "manual",
  steps = {
    { ask = "A repository on GitHub holds an export of testing export, at its top or in the folder export?" },
    {
      ask = "On a phone that is not paired, Load from GitHub, Sign in to GitHub: the browser opens GitHub's page for"
        .. " a new token with the name testing mobil and read access filled in?",
    },
    {
      ask = "After pasting the token the window shows your repositories, and typing a part of a name narrows them down?",
    },
    { ask = "A repository that is not in the list opens by its https address?" },
    { ask = "After Load the fleet of the export is on the page, with the time it was loaded?" },
    {
      ask = "The app closed and opened again, and the phone started anew: the fleet is there without asking for a token?",
    },
    { ask = "A new export pushed to the repository: a tap on Read again shows it?" },
    { ask = "In flight mode Read again says that GitHub does not answer, and the fleet stays?" },
    {
      ask = "Settings, Connection, Disconnect and delete: the app shows the pairing page, and Load from GitHub asks for a token again?",
    },
  },
}
