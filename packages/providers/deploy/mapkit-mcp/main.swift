// MapKit MCP 服务（stdio）
//
// 依赖 macOS 系统 MapKit，无需 API Key、无需开发者账号。
// 只做地图与路线：POI 搜索、地理编码、逆地理、驾车/步行路线。
//
// 坐标说明：中国大陆的坐标是 GCJ-02（与高德同源），境外为 WGS-84。
// 实测：把 GCJ-02 坐标喂给 MapKit 显示正确；喂 WGS-84 会偏约 500 米。

import Foundation
import MapKit
import CoreLocation

// MARK: - 基础工具

func pumpRunLoop(_ block: (@escaping () -> Void) -> Void) {
    let semaphore = DispatchSemaphore(value: 0)
    block { semaphore.signal() }
    while semaphore.wait(timeout: .now()) == .timedOut {
        RunLoop.current.run(mode: .default, before: Date(timeIntervalSinceNow: 0.05))
    }
}

func send(_ object: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: object),
          let text = String(data: data, encoding: .utf8) else { return }
    FileHandle.standardOutput.write((text + "\n").data(using: .utf8)!)
}

func logStderr(_ message: String) {
    FileHandle.standardError.write(("[mapkit-mcp] " + message + "\n").data(using: .utf8)!)
}

struct ToolError: Error, LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

func number(_ value: Any?) -> Double? {
    if let d = value as? Double { return d }
    if let i = value as? Int { return Double(i) }
    if let s = value as? String, let d = Double(s) { return d }
    return nil
}

func string(_ value: Any?) -> String? {
    guard let s = value as? String else { return nil }
    let trimmed = s.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.isEmpty ? nil : trimmed
}

func bool(_ value: Any?) -> Bool {
    if let b = value as? Bool { return b }
    if let s = value as? String { return s == "true" || s == "1" }
    return false
}

func requireCoordinate(_ args: [String: Any]) throws -> CLLocationCoordinate2D {
    guard let lat = number(args["latitude"]), let lng = number(args["longitude"]) else {
        throw ToolError(message: "缺少 latitude / longitude")
    }
    guard (-90...90).contains(lat), (-180...180).contains(lng) else {
        throw ToolError(message: "坐标超出范围")
    }
    return CLLocationCoordinate2D(latitude: lat, longitude: lng)
}

func mapItem(latitude: Double, longitude: Double) -> MKMapItem {
    let location = CLLocation(latitude: latitude, longitude: longitude)
    if #available(macOS 26.0, *) {
        return MKMapItem(location: location, address: nil)
    }
    return MKMapItem(placemark: MKPlacemark(coordinate: location.coordinate))
}

func addressText(_ item: MKMapItem) -> String {
    if #available(macOS 26.0, *), let address = item.address,
       !address.fullAddress.isEmpty {
        return address.fullAddress
    }
    return item.placemark.title ?? ""
}

func point(_ item: MKMapItem) -> CLLocationCoordinate2D {
    if #available(macOS 26.0, *) {
        return item.location.coordinate
    }
    return item.placemark.coordinate
}

func inMainlandChina(_ latitude: Double, _ longitude: Double) -> Bool {
    (18.0...53.6).contains(latitude) && (73.5...135.1).contains(longitude)
}

func coordinateNote(_ latitude: Double, _ longitude: Double) -> String {
    inMainlandChina(latitude, longitude)
        ? "GCJ-02（与高德同源，可直接叠加高德/Apple Maps 数据）"
        : "WGS-84"
}

// MARK: - 工具实现

func searchPlaces(_ args: [String: Any]) throws -> [String: Any] {
    guard let query = string(args["query"]) else { throw ToolError(message: "缺少 query") }
    let limit = min(max(Int(number(args["limit"]) ?? 10), 1), 25)
    let request = MKLocalSearch.Request()
    request.naturalLanguageQuery = query

    var center: CLLocationCoordinate2D?
    if let lat = number(args["centerLatitude"]), let lng = number(args["centerLongitude"]) {
        center = CLLocationCoordinate2D(latitude: lat, longitude: lng)
        let radius = max(number(args["radiusMeters"]) ?? 5000, 100)
        request.region = MKCoordinateRegion(center: center!,
                                            latitudinalMeters: radius * 2,
                                            longitudinalMeters: radius * 2)
    }

    let search = MKLocalSearch(request: request)
    var items: [MKMapItem] = []
    var failure: Error?
    pumpRunLoop { done in
        search.start { response, error in
            items = response?.mapItems ?? []
            failure = error
            done()
        }
    }
    if let failure, items.isEmpty {
        let ns = failure as NSError
        throw ToolError(message: describe(ns))
    }

    let results: [[String: Any]] = items.prefix(limit).map { item in
        let coordinate = point(item)
        var row: [String: Any] = [
            "name": item.name ?? "",
            "latitude": coordinate.latitude,
            "longitude": coordinate.longitude,
            "address": addressText(item),
        ]
        if let phone = item.phoneNumber { row["phone"] = phone }
        if let url = item.url?.absoluteString { row["url"] = url }
        if let category = item.pointOfInterestCategory?.rawValue { row["category"] = category }
        if let zone = item.timeZone?.identifier { row["timeZone"] = zone }
        return row
    }
    let reference = center ?? items.first.map { point($0) }
    return [
        "query": query,
        "count": results.count,
        "coordinateSystem": coordinateNote(reference?.latitude ?? 0, reference?.longitude ?? 0),
        "results": results,
    ]
}

func geocode(_ args: [String: Any]) throws -> [String: Any] {
    guard let address = string(args["address"]) else { throw ToolError(message: "缺少 address") }
    let geocoder = CLGeocoder()
    var marks: [CLPlacemark] = []
    var failure: Error?
    pumpRunLoop { done in
        geocoder.geocodeAddressString(address) { placemarks, error in
            marks = placemarks ?? []
            failure = error
            done()
        }
    }
    if let failure, marks.isEmpty {
        throw ToolError(message: describe(failure as NSError))
    }
    let results: [[String: Any]] = marks.prefix(5).compactMap { mark in
        guard let location = mark.location else { return nil }
        var row: [String: Any] = [
            "name": mark.name ?? "",
            "latitude": location.coordinate.latitude,
            "longitude": location.coordinate.longitude,
            "country": mark.country ?? "",
            "administrativeArea": mark.administrativeArea ?? "",
            "locality": mark.locality ?? "",
        ]
        if let postal = mark.postalCode { row["postalCode"] = postal }
        return row
    }
    let first = results.first
    return [
        "address": address,
        "count": results.count,
        "coordinateSystem": coordinateNote((first?["latitude"] as? Double) ?? 0,
                                           (first?["longitude"] as? Double) ?? 0),
        "results": results,
    ]
}

func reverseGeocode(_ args: [String: Any]) throws -> [String: Any] {
    let coordinate = try requireCoordinate(args)
    let geocoder = CLGeocoder()
    var marks: [CLPlacemark] = []
    var failure: Error?
    pumpRunLoop { done in
        geocoder.reverseGeocodeLocation(CLLocation(latitude: coordinate.latitude,
                                                  longitude: coordinate.longitude)) { placemarks, error in
            marks = placemarks ?? []
            failure = error
            done()
        }
    }
    if let failure, marks.isEmpty {
        throw ToolError(message: describe(failure as NSError))
    }
    guard let mark = marks.first else {
        throw ToolError(message: "该坐标没有地址信息")
    }
    var row: [String: Any] = [
        "name": mark.name ?? "",
        "country": mark.country ?? "",
        "countryCode": mark.isoCountryCode ?? "",
        "administrativeArea": mark.administrativeArea ?? "",
        "locality": mark.locality ?? "",
        "subLocality": mark.subLocality ?? "",
        "thoroughfare": mark.thoroughfare ?? "",
        "subThoroughfare": mark.subThoroughfare ?? "",
        "latitude": mark.location?.coordinate.latitude ?? coordinate.latitude,
        "longitude": mark.location?.coordinate.longitude ?? coordinate.longitude,
    ]
    if let postal = mark.postalCode { row["postalCode"] = postal }
    return [
        "coordinateSystem": coordinateNote(coordinate.latitude, coordinate.longitude),
        "result": row,
    ]
}

func directions(_ args: [String: Any]) throws -> [String: Any] {
    guard let fromLat = number(args["fromLatitude"]), let fromLng = number(args["fromLongitude"]),
          let toLat = number(args["toLatitude"]), let toLng = number(args["toLongitude"]) else {
        throw ToolError(message: "需要 fromLatitude/fromLongitude/toLatitude/toLongitude")
    }
    let mode = (string(args["mode"]) ?? "automobile").lowercased()
    let transport: MKDirectionsTransportType
    switch mode {
    case "automobile", "driving", "car": transport = .automobile
    case "walking", "walk": transport = .walking
    case "transit", "bus", "subway": transport = .transit
    case "any": transport = .any
    default: throw ToolError(message: "mode 只支持 automobile / walking / transit / any")
    }

    let request = MKDirections.Request()
    request.source = mapItem(latitude: fromLat, longitude: fromLng)
    request.destination = mapItem(latitude: toLat, longitude: toLng)
    request.transportType = transport
    request.requestsAlternateRoutes = false
    if let raw = string(args["departureDate"]) {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        if let date = formatter.date(from: raw) { request.departureDate = date }
    }

    let calculator = MKDirections(request: request)
    var route: MKRoute?
    var failure: Error?
    pumpRunLoop { done in
        calculator.calculate { response, error in
            route = response?.routes.first
            failure = error
            done()
        }
    }
    if let failure, route == nil {
        let ns = failure as NSError
        var message = describe(ns)
        if ns.code == 5 {
            message += transport == .transit
                ? "（该区域没有公交数据；中国大陆实测公交路线不可用，请改用高德）"
                : "（该区域没有可用路线数据）"
        }
        throw ToolError(message: message)
    }
    guard let route else { throw ToolError(message: "没有找到路线") }

    let steps: [[String: Any]] = route.steps.prefix(40).map { step in
        ["instruction": step.instructions, "distanceMeters": Int(step.distance)]
    }
    var result: [String: Any] = [
        "mode": mode,
        "routeName": route.name,
        "distanceKm": (route.distance / 100.0).rounded() / 10,
        "durationMinutes": Int((route.expectedTravelTime / 60.0).rounded()),
        "stepCount": route.steps.count,
        "steps": steps,
        "coordinateSystem": coordinateNote(fromLat, fromLng),
    ]
    if bool(args["includeGeometry"]) {
        var coordinates: [[Double]] = []
        let pointCount = route.polyline.pointCount
        let points = route.polyline.points()
        let stride = max(1, pointCount / 200)
        for index in Swift.stride(from: 0, to: pointCount, by: stride) {
            let coordinate = points[index].coordinate
            coordinates.append([coordinate.latitude, coordinate.longitude])
        }
        result["geometry"] = coordinates
    }
    return result
}

func describe(_ error: NSError) -> String {
    switch (error.domain, error.code) {
    case ("MKErrorDomain", 2): return "MapKit 服务不可用（MKErrorDomain 2）。境外区域在部分网络下不可达"
    case ("MKErrorDomain", 4): return "没有找到匹配结果（MKErrorDomain 4）。境外 POI 在当前网络/账号下不可用"
    case ("MKErrorDomain", 5): return "该位置没有路线数据（MKErrorDomain 5）"
    case ("kCLErrorDomain", 8): return "地理编码失败（kCLErrorDomain 8）"
    default: return "\(error.domain) \(error.code)：\(error.localizedDescription)"
    }
}

// MARK: - 工具清单

let tools: [[String: Any]] = [
    [
        "name": "mapkit_search_places",
        "description": "用 Apple Maps 搜索地点（POI）。返回名称、地址、经纬度、电话、分类。中国区坐标是 GCJ-02（与高德同源）。不提供评分、营业时间、门票价格。",
        "inputSchema": [
            "type": "object",
            "properties": [
                "query": ["type": "string", "description": "自然语言查询，如「深圳南山 酒店」「外滩」"],
                "centerLatitude": ["type": "number", "description": "可选，搜索中心纬度（GCJ-02）"],
                "centerLongitude": ["type": "number", "description": "可选，搜索中心经度（GCJ-02）"],
                "radiusMeters": ["type": "number", "description": "可选，搜索半径，默认 5000"],
                "limit": ["type": "integer", "description": "返回条数上限，默认 10，最大 25"],
            ],
            "required": ["query"],
        ],
    ],
    [
        "name": "mapkit_geocode",
        "description": "地址转经纬度（正向地理编码）。适合把中文地址解析成坐标再叠加到地图上。",
        "inputSchema": [
            "type": "object",
            "properties": [
                "address": ["type": "string", "description": "地址文本，如「深圳市南山区桃园东路7号」"],
            ],
            "required": ["address"],
        ],
    ],
    [
        "name": "mapkit_reverse_geocode",
        "description": "经纬度转地址（逆地理编码）。返回国家、省、市、区、街道与门牌。",
        "inputSchema": [
            "type": "object",
            "properties": [
                "latitude": ["type": "number"],
                "longitude": ["type": "number"],
            ],
            "required": ["latitude", "longitude"],
        ],
    ],
    [
        "name": "mapkit_directions",
        "description": "两点路线规划。mode 支持 automobile / walking / transit / any。返回距离、耗时分钟和分段导航指令。注意：中国大陆实测 transit（公交地铁）无数据，请改用高德。",
        "inputSchema": [
            "type": "object",
            "properties": [
                "fromLatitude": ["type": "number"],
                "fromLongitude": ["type": "number"],
                "toLatitude": ["type": "number"],
                "toLongitude": ["type": "number"],
                "mode": ["type": "string", "enum": ["automobile", "walking", "transit", "any"], "description": "默认 automobile"],
                "departureDate": ["type": "string", "description": "可选，ISO8601 出发时间，公交查询时建议指定"],
                "includeGeometry": ["type": "boolean", "description": "是否返回路线折线坐标（最多 200 点）"],
            ],
            "required": ["fromLatitude", "fromLongitude", "toLatitude", "toLongitude"],
        ],
    ],
]

let handlers: [String: ([String: Any]) throws -> [String: Any]] = [
    "mapkit_search_places": searchPlaces,
    "mapkit_geocode": geocode,
    "mapkit_reverse_geocode": reverseGeocode,
    "mapkit_directions": directions,
]

// MARK: - JSON-RPC 主循环

func handle(_ message: [String: Any]) {
    let id = message["id"]
    let method = message["method"] as? String ?? ""

    switch method {
    case "initialize":
        send([
            "jsonrpc": "2.0",
            "id": id ?? NSNull(),
            "result": [
                "protocolVersion": "2025-03-26",
                "capabilities": ["tools": ["listChanged": false]],
                "serverInfo": ["name": "mapkit-mcp", "version": "0.1.0"],
            ],
        ])
    case "notifications/initialized", "notifications/cancelled":
        return
    case "ping":
        send(["jsonrpc": "2.0", "id": id ?? NSNull(), "result": [:]])
    case "tools/list":
        send(["jsonrpc": "2.0", "id": id ?? NSNull(), "result": ["tools": tools]])
    case "tools/call":
        let params = message["params"] as? [String: Any] ?? [:]
        let name = params["name"] as? String ?? ""
        let arguments = params["arguments"] as? [String: Any] ?? [:]
        guard let handler = handlers[name] else {
            send(["jsonrpc": "2.0", "id": id ?? NSNull(),
                  "error": ["code": -32601, "message": "未知工具：\(name)"]])
            return
        }
        do {
            let value = try handler(arguments)
            let data = try JSONSerialization.data(withJSONObject: value, options: [])
            let text = String(data: data, encoding: .utf8) ?? "{}"
            send([
                "jsonrpc": "2.0",
                "id": id ?? NSNull(),
                "result": ["content": [["type": "text", "text": text]], "isError": false],
            ])
        } catch {
            send([
                "jsonrpc": "2.0",
                "id": id ?? NSNull(),
                "result": ["content": [["type": "text", "text": (error as? ToolError)?.message ?? error.localizedDescription]], "isError": true],
            ])
        }
    default:
        if id != nil {
            send(["jsonrpc": "2.0", "id": id ?? NSNull(),
                  "error": ["code": -32601, "message": "未知方法：\(method)"]])
        }
    }
}

logStderr("ready (MapKit stdio)")
while let line = readLine(strippingNewline: true) {
    let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { continue }
    guard let data = trimmed.data(using: .utf8),
          let message = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
        send(["jsonrpc": "2.0", "id": NSNull(), "error": ["code": -32700, "message": "parse error"]])
        continue
    }
    handle(message)
}
