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
        if args.iter().any(|s|s=="--dump-single-json"){
            let id=args.iter().find_map(|s|s.split("watch?v=").nth(1)).unwrap();
            if id=="Direct_File"{println!("{{\"id\":\"{id}\",\"duration\":1,\"url\":\"https://rr1.googlevideo.com/videoplayback?token=fixture\",\"ext\":\"mp4\",\"protocol\":\"https\",\"vcodec\":\"avc1\",\"acodec\":\"aac\",\"height\":360,\"fps\":30}}");return;}
            println!("{{\"id\":\"{id}\",\"duration\":1,\"requested_formats\":[{{\"format_id\":\"video\",\"url\":\"https://rr1.googlevideo.com/videoplayback\",\"protocol\":\"https\",\"vcodec\":\"avc1\",\"acodec\":\"none\",\"height\":360,\"fps\":30}},{{\"format_id\":\"audio\",\"url\":\"https://rr1.googlevideo.com/videoplayback\",\"protocol\":\"https\",\"vcodec\":\"none\",\"acodec\":\"aac\"}}]}}");return;
        }
        let mut conversion_failure=false;
        if args.iter().any(|s|s=="--load-info-json"){use std::io::Read;let mut metadata=String::new();io::stdin().read_to_string(&mut metadata).unwrap();conversion_failure=metadata.contains("ConvertFail");}
        // Model yt-dlp owning a child, rather than returning media metadata.
        use std::os::windows::process::CommandExt;
        let binary=std::path::Path::new(&args[0]).with_file_name("ffmpeg.exe");
        let mut command=std::process::Command::new(binary);command.args(&args[1..]);
        if conversion_failure { eprintln!("WARNING: Connection reset by peer https://private/token?secret=DO_NOT_EXPOSE");command.arg("--fixture-conversion-failure"); }
        let status=command.creation_flags(0x08000000).status().unwrap();
        std::process::exit(status.code().unwrap_or(1));
    }
    std::fs::write(std::path::Path::new(&args[0]).with_file_name("fixture-child.pid"),std::process::id().to_string()).unwrap();
    if args.iter().any(|s|s=="--fixture-conversion-failure") {
        thread::sleep(Duration::from_millis(100));
        eprintln!("SNAGLY_PROCESS:started\nERROR: Postprocessing: Conversion failed! https://private/token?secret=DO_NOT_EXPOSE");
        std::process::exit(1);
    }
    let file_mode=args.iter().any(|s|s=="--load-info-json");
    let audio=args.iter().any(|s|s.contains("-f mp3"))||args.windows(2).any(|s|s==["--audio-format","mp3"]);
    let mut bytes=if audio{include_bytes!("../../../tests/e2e/fixtures/native-audio.mp3").to_vec()}else{include_bytes!("../../../tests/e2e/fixtures/clip.mp4").to_vec()};
    if !audio{let size=2*1024*1024u32;bytes.extend(size.to_be_bytes());bytes.extend(b"free");bytes.resize(bytes.len()+size as usize-8,0);}
    let failed=args.iter().any(|s|s.contains("Fail_Stream"));
    let slow=args.iter().any(|s|s.contains("Slow_Stream")||s.contains("Delay_Start"));
    let mut file=if file_mode{let output=&args[args.iter().position(|s|s=="--output").unwrap()+1];Some(std::fs::File::create(output.replace("%(ext)s",if audio{"mp3"}else{"mp4"})).unwrap())}else{None};
    let mut received=0;
    for chunk in bytes.chunks(bytes.len().div_ceil(if slow{30}else{3})){
        if let Some(file)=&mut file{file.write_all(chunk).unwrap();received+=chunk.len();eprintln!("SNAGLY_PROGRESS:{{\"format\":\"video\",\"progress\":{{\"downloaded_bytes\":{received},\"total_bytes\":{},\"speed\":1048576,\"eta\":1}}}}",bytes.len());}
        else if io::stdout().write_all(chunk).and_then(|_|io::stdout().flush()).is_err(){return;}
        thread::sleep(Duration::from_millis(700));
        if failed{std::process::exit(1);}
    }
    if file_mode{eprintln!("SNAGLY_PROCESS:started");thread::sleep(Duration::from_millis(500));}
}
