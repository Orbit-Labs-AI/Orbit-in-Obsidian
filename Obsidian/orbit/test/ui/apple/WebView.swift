import AppKit
import WebKit

@main
@MainActor
struct WebView {
    static func main() async throws {
        let args = CommandLine.arguments
        let url = URL(string: args[1])!
        let output = URL(fileURLWithPath: args[2], isDirectory: true)
        let script = "return await (await import(location.origin + '/test/ui/apple/inspect.js')).check(row, page)"
        let rows = try JSONSerialization.jsonObject(with: Data(args[3].utf8)) as! [[String: Any]]
        NSApplication.shared.setActivationPolicy(.prohibited)
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 375, height: 812), configuration: config)
        let window = NSWindow(contentRect: view.frame, styleMask: .borderless, backing: .buffered, defer: false)
        window.contentView = view
        window.setFrameOrigin(NSPoint(x: -4000, y: 0))
        window.orderFrontRegardless()
        defer { view.stopLoading(); window.orderOut(nil) }
        let pages = try JSONSerialization.jsonObject(with: Data(args[4].utf8)) as! [String: String]
        for (page, pathName) in pages.sorted(by: { $0.key < $1.key }) {
            let address = URL(string: pathName, relativeTo: url)!.absoluteURL
            view.load(URLRequest(url: address))
            for _ in 0..<300 {
                if view.url == address && !view.isLoading { break }
                try await Task.sleep(for: .milliseconds(50))
            }
            guard view.url == address && !view.isLoading else { throw URLError(.timedOut) }
            for row in rows {
                let width = row["width"] as! Int
                let height = row["height"] as! Int
                let theme = row["theme"] as! String
                let name = "\(page)-\(width)-\(theme)"
                window.setContentSize(NSSize(width: width, height: height))
                window.appearance = NSAppearance(named: theme == "dark" ? .darkAqua : .aqua)
                let path = output.appendingPathComponent(name)
                let result: Any
                do {
                    result = try await view.callAsyncJavaScript(script, arguments: ["row": row, "page": page], in: nil, contentWorld: .page) as Any
                } catch {
                    result = ["errors": [String(describing: error as NSError)]]
                }
                let data = try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])
                try data.write(to: path.appendingPathExtension("json"))
                let image = try await view.takeSnapshot(configuration: nil)
                guard let bytes = image.tiffRepresentation, let png = NSBitmapImageRep(data: bytes)?.representation(using: .png, properties: [:]) else { throw CocoaError(.fileWriteUnknown) }
                try png.write(to: path.appendingPathExtension("png"))
                print("\(name) \(page)")
            }
        }
    }
}
