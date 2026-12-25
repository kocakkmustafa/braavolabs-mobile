Pod::Spec.new do |s|
  s.name = 'SessionReply'
  s.version = '1.0.0'
  s.summary = 'Keeps the app awake while an answer given on a notification is sent'
  s.homepage = 'https://braavolabs.com'
  s.author = 'Yula Lab'
  s.license = 'Proprietary'
  s.source = { :git => 'https://github.com/kocakkmustafa/braavolabs-mobile.git' }
  s.platform = :ios, '16.4'
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'ExpoNotifications'
  s.source_files = '*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
