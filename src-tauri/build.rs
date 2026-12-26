fn main() {
    #[cfg(target_os = "macos")]
    {
        use std::path::PathBuf;
        use std::process::Command;

        println!("cargo:rerun-if-changed=src/macos_snapshot.m");
        let out_dir = PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR missing"));
        let obj_path = out_dir.join("macos_snapshot.o");
        let lib_path = out_dir.join("libcodexhud_snapshot.a");

        let status = Command::new("clang")
            .args([
                "-c",
                "-fobjc-arc",
                "-O2",
                "-x",
                "objective-c",
                "src/macos_snapshot.m",
                "-o",
            ])
            .arg(&obj_path)
            .status()
            .expect("failed to run clang for macos_snapshot.m");
        assert!(status.success(), "clang failed compiling macos_snapshot.m");

        let ar_status = Command::new("ar")
            .args(["rcs"])
            .arg(&lib_path)
            .arg(&obj_path)
            .status()
            .expect("failed to run ar for libcodexhud_snapshot.a");
        assert!(ar_status.success(), "ar failed creating libcodexhud_snapshot.a");

        println!("cargo:rustc-link-search=native={}", out_dir.display());
        println!("cargo:rustc-link-lib=static=codexhud_snapshot");
        println!("cargo:rustc-link-lib=framework=WebKit");
        println!("cargo:rustc-link-lib=framework=AppKit");
    }

    tauri_build::build();
}
