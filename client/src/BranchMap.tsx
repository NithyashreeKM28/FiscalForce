import { CircleMarker, MapContainer, Polyline, Popup, TileLayer } from 'react-leaflet';

export default function BranchMap({branches,vehicles,height='440px'}:{branches:any[];vehicles:any[];height?:string}) {
  const coordinates=[...branches,...vehicles].filter(item=>typeof item.latitude==='number'&&typeof item.longitude==='number');
  const center: [number,number]=coordinates.length
    ?[coordinates.reduce((sum,item)=>sum+item.latitude,0)/coordinates.length,coordinates.reduce((sum,item)=>sum+item.longitude,0)/coordinates.length]
    :[12.9716,77.5946];
  return <div className="map-frame" style={{height}}>
    <MapContainer center={center} zoom={11} scrollWheelZoom>
      <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"/>
      {branches.map(branch=>{
        const color=branch.status==='Critical'||branch.availability==='Low'?'#d64545':branch.status==='Surplus'||branch.availability==='Good'?'#2d9c75':'#e5a331';
        return <CircleMarker key={`branch-${branch.id}`} center={[branch.latitude,branch.longitude]} radius={10} pathOptions={{color,fillColor:color,fillOpacity:.85}}>
          <Popup><strong>{branch.name}</strong><br/>{branch.address}<br/>{branch.availability?`Indicative availability: ${branch.availability}`:`Allocatable: ₹${Number(branch.allocatableCash||0).toLocaleString('en-IN')}`}<br/>{branch.status||''}</Popup>
        </CircleMarker>;
      })}
      {vehicles.map(vehicle=><CircleMarker key={`van-${vehicle.id}`} center={[vehicle.latitude,vehicle.longitude]} radius={8} pathOptions={{color:'#3478d4',fillColor:'#3478d4',fillOpacity:1}}>
        <Popup><strong>{vehicle.vehicle_code}</strong><br/>Driver: {vehicle.driver_name||'Unassigned'}<br/>Status: {vehicle.status}{vehicle.transfer_code&&<><br/>Trip: {vehicle.transfer_code}<br/>Amount: ₹{Number(vehicle.transfer_amount).toLocaleString('en-IN')}</>}</Popup>
      </CircleMarker>)}
      {vehicles.filter(vehicle=>vehicle.transfer_status==='In Transit'&&vehicle.source_branch_id&&vehicle.destination_branch_id).map(vehicle=>{
        const source=branches.find(branch=>branch.id===vehicle.source_branch_id);
        const destination=branches.find(branch=>branch.id===vehicle.destination_branch_id);
        return source&&destination?<Polyline key={`route-${vehicle.id}`} positions={[[source.latitude,source.longitude],[vehicle.latitude,vehicle.longitude],[destination.latitude,destination.longitude]]} pathOptions={{color:'#3478d4',dashArray:'7 7'}}/>:null;
      })}
    </MapContainer>
    <div className="map-legend"><span><i className="green-dot"/>Surplus / Good</span><span><i className="amber-dot"/>Moderate / Limited</span><span><i className="red-dot"/>Critical / Low</span><span><i className="blue-dot"/>Vehicle</span></div>
  </div>;
}
