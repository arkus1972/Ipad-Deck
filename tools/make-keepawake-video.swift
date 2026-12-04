// Generates static/keepawake.mp4: 2 s of a black 64x64 frame (H.264 Baseline) + silent AAC track.
// The audio track is required: WebKit only blocks display sleep for media that has both video and audio.
// Usage (Terminal): swift tools/make-keepawake-video.swift static/keepawake.mp4
import AVFoundation
import CoreVideo

let args = CommandLine.arguments
guard args.count == 2 else { print("usage: make-keepawake-video.swift <out.mp4>"); exit(2) }
let url = URL(fileURLWithPath: args[1])
try? FileManager.default.removeItem(at: url)

let side = 64, fps: Int32 = 5, seconds = 2, sampleRate = 22050.0
let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
let video = AVAssetWriterInput(mediaType: .video, outputSettings: [
    AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: side, AVVideoHeightKey: side,
    AVVideoCompressionPropertiesKey: [AVVideoProfileLevelKey: AVVideoProfileLevelH264BaselineAutoLevel,
                                      AVVideoAverageBitRateKey: 20_000]])
let audio = AVAssetWriterInput(mediaType: .audio, outputSettings: [
    AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: sampleRate, AVNumberOfChannelsKey: 1,
    AVEncoderBitRateKey: 32_000])
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: video, sourcePixelBufferAttributes: [
    kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: side,
    kCVPixelBufferHeightKey as String: side])
writer.add(video); writer.add(audio)
guard writer.startWriting() else { print("startWriting failed: \(String(describing: writer.error))"); exit(1) }
writer.startSession(atSourceTime: .zero)

var pb: CVPixelBuffer?
CVPixelBufferCreate(nil, side, side, kCVPixelFormatType_32BGRA, nil, &pb)
guard let frame = pb else { print("pixel buffer failed"); exit(1) }
CVPixelBufferLockBaseAddress(frame, [])
memset(CVPixelBufferGetBaseAddress(frame), 0, CVPixelBufferGetDataSize(frame))
CVPixelBufferUnlockBaseAddress(frame, [])
for i in 0..<(Int(fps) * seconds) {
    while !video.isReadyForMoreMediaData { usleep(1000) }
    guard adaptor.append(frame, withPresentationTime: CMTime(value: CMTimeValue(i), timescale: fps)) else {
        print("video append failed: \(String(describing: writer.error))"); exit(1)
    }
}
video.markAsFinished()

// Silent PCM, chunked; the encoder turns it into AAC.
var asbd = AudioStreamBasicDescription(mSampleRate: sampleRate, mFormatID: kAudioFormatLinearPCM,
    mFormatFlags: kLinearPCMFormatFlagIsSignedInteger | kLinearPCMFormatFlagIsPacked, mBytesPerPacket: 2,
    mFramesPerPacket: 1, mBytesPerFrame: 2, mChannelsPerFrame: 1, mBitsPerChannel: 16, mReserved: 0)
var fmt: CMAudioFormatDescription?
CMAudioFormatDescriptionCreate(allocator: nil, asbd: &asbd, layoutSize: 0, layout: nil, magicCookieSize: 0,
                               magicCookie: nil, extensions: nil, formatDescriptionOut: &fmt)
let chunk = 1024, total = Int(sampleRate) * seconds
var pos = 0
while pos < total {
    let n = min(chunk, total - pos)
    var block: CMBlockBuffer?
    CMBlockBufferCreateWithMemoryBlock(allocator: nil, memoryBlock: nil, blockLength: n * 2, blockAllocator: nil,
        customBlockSource: nil, offsetToData: 0, dataLength: n * 2, flags: kCMBlockBufferAssureMemoryNowFlag,
        blockBufferOut: &block)
    guard let b = block else { print("block failed"); exit(1) }
    CMBlockBufferFillDataBytes(with: 0, blockBuffer: b, offsetIntoDestination: 0, dataLength: n * 2)
    var sb: CMSampleBuffer?
    CMAudioSampleBufferCreateReadyWithPacketDescriptions(allocator: nil, dataBuffer: b, formatDescription: fmt!,
        sampleCount: n, presentationTimeStamp: CMTime(value: CMTimeValue(pos), timescale: CMTimeScale(sampleRate)),
        packetDescriptions: nil, sampleBufferOut: &sb)
    while !audio.isReadyForMoreMediaData { usleep(1000) }
    guard let s = sb, audio.append(s) else { print("audio append failed: \(String(describing: writer.error))"); exit(1) }
    pos += n
}
audio.markAsFinished()

let done = DispatchSemaphore(value: 0)
writer.finishWriting { done.signal() }
done.wait()
guard writer.status == .completed else { print("failed: \(String(describing: writer.error))"); exit(1) }
print("ok: \(url.path)")
