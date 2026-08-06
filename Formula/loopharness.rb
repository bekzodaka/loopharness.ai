# Homebrew formula for loopharness.
#
# This file is the source of truth for the tap at bekzodaka/homebrew-tap.
# To cut a release:
#   1. npm publish (or `git tag vX.Y.Z && git push --tags`)
#   2. update `url` + `sha256` below to the new tarball
#   3. copy this file into the homebrew-tap repo
#
# Users then install with:
#   brew install bekzodaka/tap/loopharness
class Loopharness < Formula
  desc "Background loop runner with an AI chat CLI (endless & finite agent loops)"
  homepage "https://github.com/bekzodaka/loopharness.ai"
  url "https://registry.npmjs.org/loopharness/-/loopharness-0.1.0.tgz"
  sha256 "REPLACE_WITH_TARBALL_SHA256"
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
