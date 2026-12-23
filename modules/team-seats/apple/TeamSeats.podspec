# Buying seats needs the StoreKit of Xcode 27.3. With an older SDK the module still builds and says "not supported".
sdk = `xcrun --sdk iphoneos --show-sdk-version 2>/dev/null`.strip
multiseat = Gem::Version.correct?(sdk) && Gem::Version.new(sdk) >= Gem::Version.new('27.3')

Pod::Spec.new do |s|
  s.name = 'TeamSeats'
  s.version = '1.0.0'
  s.summary = 'App Store subscriptions with a number of seats'
  s.homepage = 'https://braavolabs.com'
  s.author = 'Yula Lab'
  s.license = 'Proprietary'
  s.source = { :git => 'https://github.com/kocakkmustafa/braavolabs-mobile.git' }
  s.platform = :ios, '17.0'
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_ACTIVE_COMPILATION_CONDITIONS' => multiseat ? '$(inherited) BRAAVO_MULTISEAT' : '$(inherited)'
  }
end
