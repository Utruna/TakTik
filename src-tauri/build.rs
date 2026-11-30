fn main() {
    // Builders kept out of the repo (see src/build_import.rs): compiled in
    // only when their file is there.
    println!("cargo::rustc-check-cfg=cfg(taktik_extra_builders)");
    println!("cargo::rerun-if-changed=src/extra_builders.rs");
    if std::path::Path::new("src/extra_builders.rs").exists() {
        println!("cargo::rustc-cfg=taktik_extra_builders");
    }
    tauri_build::build()
}
