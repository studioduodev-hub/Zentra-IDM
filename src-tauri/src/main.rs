// Prevents additional console window on Windows in release, DO NOT REMOVE!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if zentra_lib::bridge::is_native_messaging_invocation() {
        std::process::exit(zentra_lib::bridge::run_native_host_stdio());
    }
    zentra_lib::run()
}
