// Compiled only by the browser integration tests, never included in the app.
use std::{env, io::{self, Write}, thread, time::Duration};
fn main(){
    let args:Vec<_>=env::args().collect();
    if args[0].ends_with("yt-dlp.exe"){
        let message=if args.iter().any(|s|s.contains("Restricted_")){Some("Sign in to confirm your age")}
            else if args.iter().any(|s|s.contains("Network_Fai")){Some("Connection reset by peer https://private/token?secret=DO_NOT_EXPOSE")}
            else if args.iter().any(|s|s.contains("Format_Fail")){Some("Requested format is not available")}
            else{None};
        if let Some(message)=message{eprintln!("ERROR: {message}");std::process::exit(1);}
        if args.iter().any(|s|s.contains("Delay_Start")){thread::sleep(Duration::from_secs(32));}
        // Model yt-dlp owning a child, rather than returning media metadata.
        use std::os::windows::process::CommandExt;
        let binary=std::path::Path::new(&args[0]).with_file_name("ffmpeg.exe");
        let status=std::process::Command::new(binary).args(&args[1..]).creation_flags(0x08000000).status().unwrap();
        std::process::exit(status.code().unwrap_or(1));
    }
    std::fs::write(std::path::Path::new(&args[0]).with_file_name("fixture-child.pid"),std::process::id().to_string()).unwrap();
    let audio=args.iter().any(|s|s.contains("-f mp3"));
    let mut bytes=if audio{include_bytes!("../../../tests/e2e/fixtures/native-audio.mp3").to_vec()}else{include_bytes!("../../../tests/e2e/fixtures/clip.mp4").to_vec()};
    if !audio{let size=2*1024*1024u32;bytes.extend(size.to_be_bytes());bytes.extend(b"free");bytes.resize(bytes.len()+size as usize-8,0);}
    let failed=args.iter().any(|s|s.contains("Fail_Stream"));
    let slow=args.iter().any(|s|s.contains("Slow_Stream")||s.contains("Delay_Start"));
    for chunk in bytes.chunks(bytes.len().div_ceil(if slow{30}else{3})){
        if io::stdout().write_all(chunk).and_then(|_|io::stdout().flush()).is_err(){return;}
        thread::sleep(Duration::from_millis(700));
        if failed{std::process::exit(1);}
    }
}
