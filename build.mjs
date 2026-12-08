
import { copyFile, mkdir } from 'node:fs/promises'

await mkdir(new URL('dist/', import.meta.url), { recursive: true })
for (const asset of ['index.html', 'styles.css', 'app.js']) {
  await copyFile(new URL(asset, import.meta.url), new URL('dist/' + asset, import.meta.url))
}
