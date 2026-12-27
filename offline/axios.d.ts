/** What a request may say to the offline layer (offline/index.ts). */
import 'axios';

declare module 'axios' {
  interface AxiosRequestConfig {
    /**
     * `false`: never answered from, nor kept on, this device.
     * For a change that may be made offline: `base` — the version of the thing
     * this device last read (the server refuses the change if someone else has
     * changed it since); `label` — how it is named in the list of waiting
     * changes; `force` — the person saw the other version and chose theirs.
     */
    offline?: false | { base?: string; label?: string; force?: boolean };
  }
}
