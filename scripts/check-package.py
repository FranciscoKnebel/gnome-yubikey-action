import gettext
import io
import json
from pathlib import Path
from zipfile import ZipFile

root = Path(__file__).resolve().parent.parent
package_path = root / "dist" / "gnome-yubikey-action@franciscoknebel.com.shell-extension.zip"
with ZipFile(package_path) as bundle:
    entries = set(bundle.namelist())
    required = [
        "metadata.json",
        "extension.js",
        "prefs.js",
        "preferences-window.js",
        "helpers/sound-cache.js",
        "ui/indicator-state.js",
        "ui/notifications.js",
        "ui/notification-tray.js",
        "ui/prefs/alerts-page.js",
        "stylesheet.css",
        "icons/yubikey-action-symbolic.svg",
        "schemas/org.gnome.shell.extensions.gnome-yubikey-action.gschema.xml",
        "schemas/gschemas.compiled",
        "locale/languages.json",
    ]
    for entry in required:
        assert entry in entries, f"missing {entry} from package"
    metadata = json.loads(bundle.read("metadata.json"))
    assert metadata["uuid"] == "gnome-yubikey-action@franciscoknebel.com"
    assert metadata["settings-schema"] == "org.gnome.shell.extensions.gnome-yubikey-action"
    assert metadata["gettext-domain"] == "gnome-yubikey-action"
    package_json = json.loads((root / "package.json").read_text(encoding="utf-8"))
    assert package_json["version"] == metadata["version-name"]

    languages = json.loads(bundle.read("locale/languages.json"))
    for language in languages:
        catalog_path = (
            f"locale/{language['code']}/LC_MESSAGES/gnome-yubikey-action.mo"
        )
        catalog = gettext.GNUTranslations(io.BytesIO(bundle.read(catalog_path)))
        assert catalog.gettext("LANGUAGE_NAME") == language["name"], catalog_path
        if language["code"] == "pt_BR":
            assert catalog.gettext("General") == "Geral", catalog_path
print(f"Validated {len(entries)} packaged entries and {len(languages)} translation catalogs")
