// 占位：真实实现位于私有仓库 minabc555/botly-private-content，
// 构建时由 scripts/fetch-private-content.sh 拉取覆盖到本仓库工作区。
// 未经授权请勿使用，详见仓库根目录 LICENSE。

// 这个插件只 hook 开发服务器（astro dev），生产构建不经过它，
// 所以公开仓库里的空实现不影响线上产物。

export function localSyncPlugin() {
  return {
    name: 'botly-local-sync',
    apply: 'serve',
  };
}
