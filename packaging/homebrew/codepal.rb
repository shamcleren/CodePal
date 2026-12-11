cask "codepal" do
  version "1.4.11"
  sha256 :no_check

  url "https://github.com/shamcleren/CodePal/releases/download/v#{version}/CodePal-#{version}-arm64.dmg"
  name "CodePal"
  desc "Local-first Mission Control and Agent Observability for multi-agent developers"
  homepage "https://github.com/shamcleren/CodePal"

  depends_on macos: ">= :sonoma"
  depends_on arch: :arm64

  app "CodePal.app"

  zap trash: [
    "~/Library/Application Support/CodePal",
    "~/Library/Caches/ai.shamcleren.codepal",
    "~/Library/Preferences/ai.shamcleren.codepal.plist",
  ]
end
