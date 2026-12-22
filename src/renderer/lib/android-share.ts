/**
 * O WebView do Android não tem `navigator.share`, e os jogos usam-no para partilhar a imagem do pódio.
 * Na app para Android passa a existir, feito pelo Java (SharedImages.java). Nos browsers não muda nada.
 */
declare global {
  interface Window {
    VanaShare?: { share(name: string, base64: string, text: string): boolean }
  }
}

const isPng = (data?: ShareData) => data?.files?.length === 1 && data.files[0].type === 'image/png'

export function installAndroidShare() {
  const native = window.VanaShare
  if (!native || typeof navigator.share === 'function') return
  navigator.canShare = isPng
  navigator.share = async (data) => {
    if (!isPng(data)) throw new TypeError('Só dá para partilhar uma imagem')
    const file = data!.files![0]
    const url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(file)
    })
    const name = `${file.name.replace(/\.png$/, '').replace(/[^\w-]/g, '-').slice(0, 100)}.png`
    if (!native.share(name, url.slice(url.indexOf(',') + 1), data!.text ?? '')) throw new Error('Não foi possível partilhar')
  }
}
