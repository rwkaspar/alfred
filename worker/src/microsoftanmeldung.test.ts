import { test } from "node:test";
import assert from "node:assert/strict";
import { anmeldeFehler } from "./microsoftanmeldung.ts";

test("Microsoft: jede bekannte Absage wird ein Satz, mit dem man weiterkommt", () => {
  // Für eine unbekannte App antwortet die Anmeldung für alle Konten mit 50059, nicht mit 700016 wie in der Beschreibung
  assert.match(anmeldeFehler({ error: "invalid_request", error_codes: [50059], error_description: "AADSTS50059: No tenant-identifying information found" }), /kennt diese Anwendungs-ID nicht/);
  assert.match(anmeldeFehler({ error: "unauthorized_client", error_codes: [700016] }), /kennt diese Anwendungs-ID nicht/);
  assert.match(anmeldeFehler({ error: "invalid_client", error_description: "AADSTS7000218: The request body must contain …" }), /Öffentliche Clientflows zulassen/);
  assert.match(anmeldeFehler({ error: "access_denied", error_codes: [90094] }), /IT zustimmt/, "nicht „abgebrochen“: Hier hilft nur die Freigabe");
  assert.match(anmeldeFehler({ error: "authorization_declined" }), /abgebrochen/);
  assert.match(anmeldeFehler({ error: "expired_token" }), /abgelaufen/);
  assert.match(anmeldeFehler({ error: "etwas_neues", error_codes: [123456] }), /AADSTS123456/);
});
