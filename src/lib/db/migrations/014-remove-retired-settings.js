import { parseJson, stringifyJson } from "../helpers/jsonCol.js";
import { removeRetiredSettings } from "../helpers/retiredSettings.js";

const migration = {
  version: 14,
  name: "remove-retired-settings",
  up(db) {
    const row = db.get("SELECT data FROM settings WHERE id = 1");
    if (!row) return;
    const data = stringifyJson(removeRetiredSettings(parseJson(row.data, {})));
    db.run("UPDATE settings SET data = ? WHERE id = 1", [data]);
  },
};

export default migration;
