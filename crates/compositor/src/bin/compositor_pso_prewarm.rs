//! Helper autonome de précompilation des pipeline states Metal.
//!
//! Contexte : sur un MacBook Intel 2014 (macOS 12), `MTLDevice::
//! new_render_pipeline_state` échoue de façon persistante dans le processus
//! Electron ("Compilation failed", même avec retries) alors que le même
//! shader compile en 0.3 s dans un processus séparé. Ce binaire tourne HORS
//! d'Electron : il construit tous les PSO standard du compositeur, les ajoute
//! à un `MTLBinaryArchive`, et sérialise l'archive sur le disque. Le module
//! natif charge ensuite les PSO depuis l'archive — chemin rapide sans
//! MTLCompilerService.
//!
//! Usage : `compositor-pso-prewarm <chemin-archive-sortie>`

fn main() {
	#[cfg(target_os = "macos")]
	{
		std::process::exit(openscreen_compositor::compositor_macos::pso_prewarm_main());
	}
	#[cfg(not(target_os = "macos"))]
	{
		eprintln!("compositor-pso-prewarm : macOS uniquement");
		std::process::exit(1);
	}
}
