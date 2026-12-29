//! The typeface pairs' font files, shared by the Word file and the PDF
//! (Settings → Appearance: Comfortaa with Karla, or Outfit with IBM Plex
//! Sans). All SIL OFL (`core/assets/fonts/OFL-*.txt`), static instances:
//! Word handles embedded variable fonts badly, and genpdf reads only static
//! ones. Titles and headings are bold, so the display faces are embedded in
//! bold only; the body faces in regular, bold and italic.

pub(crate) const COMFORTAA_BOLD: &[u8] = include_bytes!("../assets/fonts/Comfortaa-Bold.ttf");
pub(crate) const KARLA_REGULAR: &[u8] = include_bytes!("../assets/fonts/Karla-Regular.ttf");
pub(crate) const KARLA_BOLD: &[u8] = include_bytes!("../assets/fonts/Karla-Bold.ttf");
pub(crate) const KARLA_ITALIC: &[u8] = include_bytes!("../assets/fonts/Karla-Italic.ttf");
pub(crate) const OUTFIT_BOLD: &[u8] = include_bytes!("../assets/fonts/Outfit-Bold.ttf");
pub(crate) const PLEX_REGULAR: &[u8] = include_bytes!("../assets/fonts/IBMPlexSans-Regular.ttf");
pub(crate) const PLEX_BOLD: &[u8] = include_bytes!("../assets/fonts/IBMPlexSans-Bold.ttf");
pub(crate) const PLEX_ITALIC: &[u8] = include_bytes!("../assets/fonts/IBMPlexSans-Italic.ttf");
