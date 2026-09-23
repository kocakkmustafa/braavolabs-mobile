const { withPodfile } = require('expo/config-plugins');

const BEGIN = '# @generated begin braavo-pod-deployment-target-floor';
const END = '# @generated end braavo-pod-deployment-target-floor';

function applyPodDeploymentTargetFloor(contents) {
  const previous = /^([ \t]*)# @generated begin braavo-pod-deployment-target-floor\r?\n[\s\S]*?^\1# @generated end braavo-pod-deployment-target-floor\r?\n?/gm;
  const existing = [...contents.matchAll(previous)];
  const begins = contents.split(BEGIN).length - 1;
  const ends = contents.split(END).length - 1;
  if (existing.length > 1 || begins !== existing.length || ends !== existing.length) {
    throw new Error('Pod deployment target floor has malformed or duplicate markers.');
  }
  const clean = contents.replace(previous, '');
  const calls = [...clean.matchAll(/^([ \t]*)react_native_post_install\([\s\S]*?^\1\)/gm)];
  if (calls.length !== 1) {
    throw new Error('Expected exactly one Expo react_native_post_install call.');
  }
  const call = calls[0];
  const indent = call[1];
  const block = [
    BEGIN,
    "# Resource bundle targets are not covered by Expo's application target setting.",
    "braavo_floor = podfile_properties.fetch('ios.deploymentTarget')",
    "unless braavo_floor.is_a?(String) && braavo_floor.match?(/\\A[0-9]+(?:\\.[0-9]+)*\\z/)",
    "  raise ArgumentError, 'Invalid app iOS deployment target'",
    'end',
    'installer.pods_project.targets.each do |pod_target|',
    '  pod_target.build_configurations.each do |pod_config|',
    "    current_target = pod_config.build_settings['IPHONEOS_DEPLOYMENT_TARGET']",
    '    next if current_target.nil?',
    '    unless current_target.is_a?(String) && current_target.match?(/\\A[0-9]+(?:\\.[0-9]+)*\\z/)',
    "      raise ArgumentError, 'Invalid pod iOS deployment target'",
    '    end',
    '    if Gem::Version.new(current_target) < Gem::Version.new(braavo_floor)',
    "      pod_config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = braavo_floor",
    '    end',
    '  end',
    'end',
    END,
  ].map((line) => indent + line).join('\n');
  const at = call.index + call[0].length;
  // Consume one following newline so repeated prebuilds remain byte-identical.
  const after = clean.slice(at).replace(/^\r?\n/, '');
  return clean.slice(0, at) + '\n' + block + '\n' + after;
}

function withPodDeploymentTargetFloor(config) {
  return withPodfile(config, (mod) => {
    if (mod.modResults.language !== 'rb') {
      throw new Error('Pod deployment target floor requires a Ruby Podfile.');
    }
    mod.modResults.contents = applyPodDeploymentTargetFloor(mod.modResults.contents);
    return mod;
  });
}

module.exports = withPodDeploymentTargetFloor;
module.exports.applyPodDeploymentTargetFloor = applyPodDeploymentTargetFloor;
