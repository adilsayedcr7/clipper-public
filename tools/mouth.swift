// Prints how open the mouth is in every image of a folder (sorted by name), as JSON: [0.031, 0.044, null, ...].
// Openness = height of the inner lips / width of the face; null when no face is found. Uses the face landmarks built into macOS (Vision).
import Vision
import AppKit
guard CommandLine.arguments.count > 1,
      let names = try? FileManager.default.contentsOfDirectory(atPath: CommandLine.arguments[1]) else { print("[]"); exit(1) }
var out: [String] = []
for n in names.filter({ $0.hasSuffix(".jpg") }).sorted() {
  let url = URL(fileURLWithPath: CommandLine.arguments[1]).appendingPathComponent(n)
  guard let img = NSImage(contentsOf: url), let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else { out.append("null"); continue }
  let req = VNDetectFaceLandmarksRequest()
  try? VNImageRequestHandler(cgImage: cg).perform([req])
  guard let f = (req.results ?? []).max(by: { $0.boundingBox.width < $1.boundingBox.width }), let lips = f.landmarks?.innerLips else { out.append("null"); continue }
  let ys = lips.normalizedPoints.map { $0.y }, xs = lips.normalizedPoints.map { $0.x }
  // landmark points are fractions of the face box: the face is f.boundingBox.width wide in image fractions, as tall as it is high
  let h = (ys.max()! - ys.min()!) * f.boundingBox.height * Double(cg.height)
  let w = f.boundingBox.width * Double(cg.width)
  _ = xs
  out.append(String(format: "%.4f", h / w))
}
print("[" + out.joined(separator: ",") + "]")
