#!/bin/bash
# =============================================================================
# 从私有仓库拉取核心内容（构建期执行）
# =============================================================================
# 公开仓库只保留页面骨架与组件，文章数据、站点配置、后台系统等核心资产放在
# 私有仓库 minabc555/botly-private-content。Cloudflare 构建时先跑这个脚本，
# 把私有内容覆盖进来，再执行 pnpm build —— 线上产物与完整仓库一致。
#
# 需要的环境变量（在 Cloudflare Dashboard → Settings → Build → Build variables
# 与 secrets 中配置，仓库里不要出现）：
#   PRIVATE_REPO        私有仓库地址，如 https://github.com/minabc555/botly-private-content.git
#   PRIVATE_REPO_TOKEN  只读访问令牌（GitHub Fine-grained PAT，权限限定该私有仓库的 Contents:Read）
#
# 本地开发时，如果这些变量不存在，脚本会跳过并使用仓库内的占位内容，
# 这样公开仓库 clone 下来依然能构建（得到一个空壳站点）。
# =============================================================================
set -e

PRIVATE_REPO="${PRIVATE_REPO:-}"
PRIVATE_REPO_TOKEN="${PRIVATE_REPO_TOKEN:-}"

if [ -z "$PRIVATE_REPO" ] || [ -z "$PRIVATE_REPO_TOKEN" ]; then
  echo "[fetch-private] 未配置 PRIVATE_REPO / PRIVATE_REPO_TOKEN，跳过（使用仓库内占位内容）"
  exit 0
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

echo "[fetch-private] 拉取私有内容: $PRIVATE_REPO"

# 只取 main 分支的浅克隆
git clone --depth 1 --branch main \
  "https://x-access-token:${PRIVATE_REPO_TOKEN}@github.com/${PRIVATE_REPO#https://github.com/}" \
  "$TMP_DIR/private" 2>&1 | sed 's|https://x-access-token:[^@]*@|https://***@|'

if [ ! -d "$TMP_DIR/private" ]; then
  echo "[fetch-private] 拉取失败，构建中止（线上将无法部署）"
  exit 1
fi

# 覆盖核心资产（路径与私有仓库完全一致）
echo "[fetch-private] 覆盖核心内容..."
cp -R "$TMP_DIR/private/src/."        src/        2>/dev/null || true
cp -R "$TMP_DIR/private/public/."      public/     2>/dev/null || true
cp -R "$TMP_DIR/private/scripts/."     scripts/    2>/dev/null || true

# 清理可能残留的占位文件
rm -f src/data/posts.json.placeholder \
      src/data/site-settings.json.placeholder \
      public/admin/index.html.placeholder 2>/dev/null || true

echo "[fetch-private] 完成"
