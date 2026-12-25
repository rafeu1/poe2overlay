import path from "path";
import { app } from "electron";

// Must be imported first. Keeps settings and the single instance lock separate
// from the original Exiled Exchange 2, also in development, where the name
// is taken from package.json.
app.setPath("userData", path.join(app.getPath("appData"), "poe2-overlay"));
