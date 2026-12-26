# C2 离线混音证据（ADR-0012 G1 N8 归档）

`c2-audio-ffprobe.json`：C2（PR #63）真浏览器（HeadlessChrome 161）AAC 编码 + 本机 ffprobe 8.1.2 实测，
Spike 同源 fixture 三形态（原音/配乐/无声床）3s：144 packets/147456 帧（72ms priming+尾量化）、
primingFrames 2112/44ms、AAC LC/48k/stereo/3.072s、响度 −19.0/−42.5/−91.0 dB。
正式 ±80ms 节拍断言与 CI ffprobe 归 C4。
