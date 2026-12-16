export const EXTENSION_UUID = "gnome-yubikey-action@franciscoknebel.com";
export const SCHEMA_ID = "org.gnome.shell.extensions.gnome-yubikey-action";
export const COMMAND_SCHEMA_ID = `${SCHEMA_ID}.command`;
export const COMMAND_BASE_PATH = "/org/gnome/shell/extensions/gnome-yubikey-action/commands/";
export const GETTEXT_DOMAIN = "gnome-yubikey-action";

export const SOCKET_FILE_NAME = "yubikey-touch-detector.socket";
export const DETECTOR_REPOSITORY_URL = "https://github.com/max-baz/yubikey-touch-detector";

export const DEFAULT_SOUND_FILE = "/usr/share/sounds/freedesktop/stereo/message-new-instant.oga";
export const DEFAULT_SOUND_VOLUME = 5.0;
export const DEFAULT_BLINK_INTERVAL_MS = 450;
export const DEFAULT_INDICATOR_POSITION = "right";

export const RECONNECT_DELAY_MS = 1000;
export const FFMPEG_TIMEOUT_MS = 15000;
export const SOUND_PROCESS_TIMEOUT_MS = 10000;

export const COMMAND_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
export const COMMAND_KEYS = ["name", "enabled", "event", "command"] as const;

export const SOUND_CACHE_SUBDIRECTORY = ["gnome-yubikey-action", "sound"] as const;
