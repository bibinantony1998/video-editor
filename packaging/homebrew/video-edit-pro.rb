# Copy this file into a separate repo named:
#   bibinantony1998/homebrew-tap
# at path:
#   Casks/video-edit-pro.rb
#
# After pushing a tag (e.g. v1.0.0) and waiting for the GitHub Actions release,
# update `version` and replace the sha256 values from the release's SHA256SUMS.txt.
#
# Users install with:
#   brew tap bibinantony1998/tap
#   brew install --cask video-edit-pro

cask "video-edit-pro" do
  arch arm: "arm64", intel: "x64"

  version "1.0.0"
  sha256 arm:   "65ee2b48a13364aa73a6082790a014de29be07b0315f24267c005e5bd097d532",
         intel: "eb6f43cb12007e71754d0391b90e645bc9ab1897d511f978caf34c90d0f62bef"

  url "https://github.com/bibinantony1998/video-editor/releases/download/v#{version}/Video-Edit-Pro-#{version}-mac-#{arch}.dmg"
  name "Video Edit Pro"
  desc "Offline multi-track video editor powered by FFmpeg WASM and local AI"
  homepage "https://github.com/bibinantony1998/video-editor"

  app "Video Edit Pro.app"

  caveats <<~EOS
    This app is unsigned (free release). If macOS blocks the first launch, run:
      xattr -cr "/Applications/Video Edit Pro.app"
    or right-click "Video Edit Pro" in Applications and choose Open.
  EOS
end
