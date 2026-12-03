// audioout - lista wyjść audio i przełączanie domyślnego wyjścia (CoreAudio).
//   audioout list            -> JSON: [{"uid","name","kind","current"}]
//   audioout set <nazwa|uid> -> ustawia domyślne wyjście (i dźwięki systemowe)
// Kompilacja: swiftc -O tools/audioout.swift -o bin/audioout
import CoreAudio
import Foundation

func address(_ selector: AudioObjectPropertySelector,
             _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
}

func allDevices() -> [AudioDeviceID] {
    var addr = address(kAudioHardwarePropertyDevices)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size) == noErr else { return [] }
    var ids = [AudioDeviceID](repeating: 0, count: Int(size) / MemoryLayout<AudioDeviceID>.size)
    guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size, &ids) == noErr else { return [] }
    return ids
}

func stringProp(_ id: AudioDeviceID, _ selector: AudioObjectPropertySelector) -> String? {
    var addr = address(selector)
    var value: Unmanaged<CFString>?
    var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    guard AudioObjectGetPropertyData(id, &addr, 0, nil, &size, &value) == noErr, let v = value else { return nil }
    return v.takeRetainedValue() as String
}

func outputChannels(_ id: AudioDeviceID) -> Int {
    var addr = address(kAudioDevicePropertyStreamConfiguration, kAudioObjectPropertyScopeOutput)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(id, &addr, 0, nil, &size) == noErr, size > 0 else { return 0 }
    let raw = UnsafeMutableRawPointer.allocate(byteCount: Int(size), alignment: MemoryLayout<AudioBufferList>.alignment)
    defer { raw.deallocate() }
    guard AudioObjectGetPropertyData(id, &addr, 0, nil, &size, raw) == noErr else { return 0 }
    let list = UnsafeMutableAudioBufferListPointer(raw.assumingMemoryBound(to: AudioBufferList.self))
    return list.reduce(0) { $0 + Int($1.mNumberChannels) }
}

func kind(_ id: AudioDeviceID) -> String {
    var addr = address(kAudioDevicePropertyTransportType)
    var t: UInt32 = 0
    var size = UInt32(MemoryLayout<UInt32>.size)
    guard AudioObjectGetPropertyData(id, &addr, 0, nil, &size, &t) == noErr else { return "other" }
    switch t {
    case kAudioDeviceTransportTypeBuiltIn: return "builtin"
    case kAudioDeviceTransportTypeHDMI, kAudioDeviceTransportTypeDisplayPort: return "display"
    case kAudioDeviceTransportTypeBluetooth, kAudioDeviceTransportTypeBluetoothLE: return "bluetooth"
    case kAudioDeviceTransportTypeUSB: return "usb"
    case kAudioDeviceTransportTypeVirtual: return "virtual"
    case kAudioDeviceTransportTypeAggregate: return "aggregate"
    case kAudioDeviceTransportTypeAirPlay: return "airplay"
    default: return "other"
    }
}

func defaultOutput() -> AudioDeviceID {
    var addr = address(kAudioHardwarePropertyDefaultOutputDevice)
    var id: AudioDeviceID = 0
    var size = UInt32(MemoryLayout<AudioDeviceID>.size)
    AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil, &size, &id)
    return id
}

func setDefault(_ selector: AudioObjectPropertySelector, _ id: AudioDeviceID) -> OSStatus {
    var addr = address(selector)
    var dev = id
    return AudioObjectSetPropertyData(AudioObjectID(kAudioObjectSystemObject), &addr, 0, nil,
                                      UInt32(MemoryLayout<AudioDeviceID>.size), &dev)
}

struct Output: Codable { let uid: String; let name: String; let kind: String; let current: Bool }

func outputs() -> [(AudioDeviceID, Output)] {
    let cur = defaultOutput()
    return allDevices().compactMap { id in
        guard outputChannels(id) > 0, let name = stringProp(id, kAudioObjectPropertyName),
              let uid = stringProp(id, kAudioDevicePropertyDeviceUID) else { return nil }
        return (id, Output(uid: uid, name: name, kind: kind(id), current: id == cur))
    }
}

func fail(_ msg: String) -> Never {
    FileHandle.standardError.write((msg + "\n").data(using: .utf8)!)
    exit(1)
}

let args = CommandLine.arguments
switch args.count > 1 ? args[1] : "" {
case "list":
    let data = (try? JSONEncoder().encode(outputs().map { $0.1 })) ?? Data("[]".utf8)
    print(String(decoding: data, as: UTF8.self))
case "set" where args.count > 2:
    let want = args[2]
    let all = outputs()
    guard let hit = all.first(where: { $0.1.uid == want }) ?? all.first(where: { $0.1.name == want })
            ?? all.first(where: { $0.1.name.lowercased() == want.lowercased() }) else {
        fail("Nie ma wyjścia audio: \(want)")
    }
    let st = setDefault(kAudioHardwarePropertyDefaultOutputDevice, hit.0)
    guard st == noErr else { fail("Nie udało się przełączyć (\(st))") }
    // Dźwięki systemowe idą za wybranym wyjściem, jak przy wyborze z paska menu.
    _ = setDefault(kAudioHardwarePropertyDefaultSystemOutputDevice, hit.0)
    print(hit.1.name)
default:
    fail("Użycie: audioout list | audioout set <nazwa|uid>")
}
