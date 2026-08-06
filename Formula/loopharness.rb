# Homebrew formula for loopharness.
#
# This file is the source of truth for the tap at bekzodaka/homebrew-tap.
# To cut a release:
#   1. git tag vX.Y.Z && git push origin vX.Y.Z && gh release create vX.Y.Z
#   2. sha256:  curl -sL <archive-tarball-url> | shasum -a 256
#   3. update `url` + `sha256` below and copy this file into the homebrew-tap repo
#
# Users then install with:
#   brew install bekzodaka/tap/loopharness
class Loopharness < Formula
  desc "Background loop runner with an AI chat CLI (endless & finite agent loops)"
  homepage "https://github.com/bekzodaka/loopharness.ai"
  url "https://github.com/bekzodaka/loopharness.ai/archive/refs/tags/v0.1.0.tar.gz"
  sha256 "ec887d52d748d4b0af15bc1f0f3780eb6eda71ff95876208be507c13ddf44ca6"
  license "MIT"

  depends_on "node"

  def install
    system "npm", "install", *std_npm_args
    bin.install_symlink Dir["#{libexec}/bin/*"]
  end

  test do
    assert_match "loopharness", shell_output("#{bin}/loopharness help")
  end
end
