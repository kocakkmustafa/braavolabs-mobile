package expo.modules.braavocore

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import uniffi.braavo_core_ffi.frameDecode
import uniffi.braavo_core_ffi.verifyVectors

// Candidate 2: Expo Modules calling UniFFI-generated Kotlin bindings
// (`uniffi-bindgen generate --language kotlin`). Skeleton: not compiled in CI.
class BraavoCoreModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("BraavoCore")

    Function("verifyVectors") { contractJson: String ->
      val r = verifyVectors(contractJson)
      "${r.passed}/${r.total}"
    }

    Function("frameDecode") { contractJson: String, stream: String, sessionId: String, wire: ByteArray ->
      frameDecode(contractJson, stream, sessionId, wire)
    }
  }
}
