// xcode's addBuildPhase puts the app's own build file of a shared source into the extension's phase as well.
// CocoaPods refuses such a project ("no parent for object"): a build file belongs to one phase. Every
// further phase gets its own build file for the same source.
module.exports = project => {
  const objects = project.hash.project.objects;
  const taken = new Set();
  for (const [kind, phases] of Object.entries(objects)) {
    if (!kind.endsWith("BuildPhase")) continue;
    for (const phase of Object.values(phases)) {
      for (const entry of phase?.files ?? []) {
        if (taken.has(entry.value)) {
          const own = project.generateUuid();
          objects.PBXBuildFile[own] = { ...objects.PBXBuildFile[entry.value] };
          objects.PBXBuildFile[own + "_comment"] = entry.comment;
          entry.value = own;
        }
        taken.add(entry.value);
      }
    }
  }
};
