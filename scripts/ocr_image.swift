import Foundation
import Vision
import AppKit

struct OCRWord: Codable {
    let text: String
    let confidence: Float
    let x: Double
    let y: Double
    let width: Double
    let height: Double
}

if CommandLine.arguments.count < 3 {
    fputs("usage: ocr_image.swift <image> <output-json>\n", stderr)
    exit(2)
}

let imagePath = CommandLine.arguments[1]
let outputPath = CommandLine.arguments[2]
let imageURL = URL(fileURLWithPath: imagePath)
let outputURL = URL(fileURLWithPath: outputPath)

try FileManager.default.createDirectory(
    at: outputURL.deletingLastPathComponent(),
    withIntermediateDirectories: true
)

guard let nsImage = NSImage(contentsOf: imageURL),
      let cgImage = nsImage.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    fputs("failed to load image\n", stderr)
    exit(1)
}

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = true
request.minimumTextHeight = 0.004
request.recognitionLanguages = ["en-US"]

let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
do {
    try handler.perform([request])
} catch {
    fputs("ocr failed: \(error)\n", stderr)
    exit(1)
}

let width = Double(cgImage.width)
let height = Double(cgImage.height)
let rows: [OCRWord] = (request.results ?? []).compactMap { observation in
    guard let candidate = observation.topCandidates(1).first else { return nil }
    let box = observation.boundingBox
    return OCRWord(
        text: candidate.string,
        confidence: candidate.confidence,
        x: box.minX * width,
        y: (1.0 - box.maxY) * height,
        width: box.width * width,
        height: box.height * height
    )
}

let data = try JSONEncoder().encode(rows)
try data.write(to: outputURL)
print("wrote \(rows.count) OCR boxes to \(outputPath)")
