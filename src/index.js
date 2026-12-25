import { bootBridgeMode } from './bridge.js'
import { bootWatchMode } from './watchBoot.js'

const isBilibiliWatch = location.hostname === 'www.bilibili.com' && location.pathname.startsWith('/video/')

if (!isBilibiliWatch) {
  bootBridgeMode()
} else {
  bootWatchMode()
}
