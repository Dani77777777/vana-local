/** O aparelho que faz de anfitrião. O build do Android (scripts/android.mjs) define `__VANA_ANDROID__`. */
declare const __VANA_ANDROID__: boolean | undefined

export const ON_ANDROID = typeof __VANA_ANDROID__ !== 'undefined' && __VANA_ANDROID__ === true

/** Para os textos ("este PC", "deste telemóvel"): as duas palavras são masculinas. */
export const HOST_DEVICE = ON_ANDROID ? 'telemóvel' : 'PC'
/** O mesmo, visto dos outros telemóveis. */
export const HOST_FROM_AFAR = ON_ANDROID ? 'telemóvel do anfitrião' : 'PC'
/** Exemplo de nome para o aparelho, nos formulários. */
export const DEVICE_NAME_EXAMPLE = ON_ANDROID ? 'Telemóvel do Daniel' : 'PC do Daniel'
