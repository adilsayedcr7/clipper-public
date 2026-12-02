// Prints the faces found in one image as JSON: [{"x":..,"y":..,"w":..,"h":..}], fractions of the image, y from the top.
// Uses the face detector built into macOS (Vision framework): no model to download, about 0.2 s per image.
import Vision
import AppKit
guard CommandLine.arguments.count > 1,
      let img = NSImage(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])),
      let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else { print("[]"); exit(1) }
let req = VNDetectFaceRectanglesRequest()
do { try VNImageRequestHandler(cgImage: cg).perform([req]) } catch { print("[]"); exit(1) }
let boxes = (req.results ?? []).map { f -> String in
  let b = f.boundingBox  // Vision's origin is bottom-left
  return String(format: "{\"x\":%.4f,\"y\":%.4f,\"w\":%.4f,\"h\":%.4f}", b.minX, 1 - b.maxY, b.width, b.height)
}
print("[" + boxes.joined(separator: ",") + "]")
